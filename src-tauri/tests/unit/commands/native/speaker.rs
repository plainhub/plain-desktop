use super::*;

#[cfg(target_os = "macos")]
static PROBE_THREAD: Mutex<Option<std::thread::ThreadId>> = Mutex::new(None);

#[cfg(target_os = "macos")]
pub(super) fn record_probe_thread() {
    *PROBE_THREAD.lock().unwrap() = Some(std::thread::current().id());
}

#[cfg(target_os = "macos")]
#[tokio::test]
async fn speaker_status_queries_core_audio_off_the_calling_thread() {
    let caller = std::thread::current().id();
    let result = native_speaker_status().await;
    assert_ne!(PROBE_THREAD.lock().unwrap().unwrap(), caller);
    assert!(result.is_ok() || result.err().as_deref() == Some("UNSUPPORTED"));
}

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
                    1.0,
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
        #[cfg(target_os = "windows")]
        source: Arc::default(),
        samples,
        ready: Mutex::new(None),
        closed: Mutex::new(None),
    };
    let pcm = (0..1921i16)
        .flat_map(|n| [n, -n])
        .flat_map(i16::to_le_bytes)
        .collect::<Vec<_>>();
    capture.deliver(&pcm, 1.0);
    let received = [3840, 3840, 4].map(|expected| {
        let packet = packets.try_recv().unwrap();
        assert_eq!(packet.len(), expected);
        packet
    });
    assert_eq!(received.concat(), pcm);
    assert!(packets.try_recv().is_err());
}

#[test]
fn system_gain_changes_both_channels_without_changing_the_source() {
    let (samples, mut packets) = mpsc::channel(1);
    let capture = CaptureContext {
        #[cfg(target_os = "windows")]
        source: Arc::default(),
        samples,
        ready: Mutex::new(None),
        closed: Mutex::new(None),
    };
    let input = [12000i16, -20000].map(i16::to_le_bytes).concat();
    for (gain, expected) in [
        (0.25, [3000i16, -5000]),
        (0.0, [0, 0]),
        (1.0, [12000, -20000]),
    ] {
        capture.deliver(&input, gain);
        assert_eq!(
            packets.try_recv().unwrap(),
            expected.map(i16::to_le_bytes).concat()
        );
    }
}
