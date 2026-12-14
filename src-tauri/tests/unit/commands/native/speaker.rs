use super::*;

#[cfg(target_os = "macos")]
#[test]
fn capture_queue_retains_consecutive_full_periods_without_a_consumer() {
    let (tx, mut rx) = mpsc::channel(CAPTURE_QUEUE_PACKETS);
    let context = CaptureContext {
        samples: tx,
        ready: Mutex::new(None),
        closed: Mutex::new(None),
    };
    for (i, chunk) in [1i16, 2].into_iter().enumerate() {
        for frames in [PACKET_FRAMES; 17].into_iter().chain([64]) {
            let mut packet = [chunk; PACKET_FRAMES * CHANNELS];
            for frame in packet.chunks_exact_mut(CHANNELS) {
                frame[1] = -chunk;
            }
            unsafe {
                samples(
                    (&context as *const CaptureContext).cast(),
                    packet.as_ptr(),
                    frames,
                )
            };
        }
        assert_eq!(rx.len(), (i + 1) * 18);
    }
    for expected in [1i16, 2] {
        for frames in [PACKET_FRAMES; 17].into_iter().chain([64]) {
            let packet = rx.try_recv().unwrap();
            assert_eq!(packet.len(), frames * CHANNELS * size_of::<i16>());
            let [l0, l1] = expected.to_le_bytes();
            let [r0, r1] = (-expected).to_le_bytes();
            assert!(packet.chunks_exact(4).all(|v| v == [l0, l1, r0, r1]));
        }
    }
}

#[test]
fn playback_preserves_stereo_frames_across_network_packet_boundaries() {
    let (samples, mut packets) = mpsc::channel(3);
    let capture = CaptureContext {
        samples,
        ready: Mutex::new(None),
        closed: Mutex::new(None),
    };
    let pcm = (0..1921i16)
        .flat_map(|n| [n, -n])
        .flat_map(i16::to_le_bytes)
        .collect::<Vec<_>>();
    capture.deliver(&pcm);
    let received = [3840, 3840, 4].map(|expected| {
        let packet = packets.try_recv().unwrap();
        assert_eq!(packet.len(), expected);
        packet
    });
    assert_eq!(received.concat(), pcm);
    assert!(packets.try_recv().is_err());
}
