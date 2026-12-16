use super::*;

fn packet(id: u32, key: bool) -> Vec<u8> {
    let mut bytes = vec![1, 0x56, key as u8];
    bytes.extend(id.to_be_bytes());
    bytes.extend(12345i64.to_be_bytes());
    bytes.extend([0, 0, 0, 1, if key { 0x65 } else { 0x41 }]);
    bytes
}

#[test]
fn checks_headers_and_preserves_packet_storage() {
    let mut stream = Stream::default();
    let now = Instant::now();
    for data in [vec![], vec![0; 15], vec![2; 20], {
        let mut v = packet(0, true);
        v[2] |= 32;
        v
    }] {
        assert!(matches!(stream.accept(data, now), Action::Unsupported));
    }
    let bytes = packet(0, true);
    let ptr = bytes.as_ptr();
    let Action::Decode(frame) = stream.accept(bytes, now) else {
        panic!()
    };
    assert_eq!(frame.bytes.as_ptr(), ptr);
    assert_eq!(frame.pts, 12345);
    assert_eq!(frame.data(), [0, 0, 0, 1, 0x65]);
}
#[test]
fn loss_waits_for_idr_and_retries_without_a_request_storm() {
    let mut stream = Stream::default();
    let now = Instant::now();
    assert!(matches!(
        stream.accept(packet(0, true), now),
        Action::Decode(_)
    ));
    assert!(matches!(
        stream.accept(packet(2, false), now),
        Action::RequestKey
    ));
    assert!(matches!(stream.accept(packet(3, false), now), Action::Skip));
    assert!(matches!(
        stream.accept(packet(4, false), now + RETRY),
        Action::RequestKey
    ));
    assert!(matches!(
        stream.accept(packet(u32::MAX, true), now + RETRY),
        Action::Decode(_)
    ));
    assert!(matches!(
        stream.accept(packet(0, false), now + RETRY),
        Action::Decode(_)
    ));
}
#[test]
fn configuration_accepts_mixed_annex_b_prefixes_and_requires_both_sets() {
    let config = [0, 0, 0, 1, 0x67, 66, 0, 31, 0, 0, 1, 0x68, 1];
    assert_eq!(parameters(&config), Some((&config[4..8], &config[11..])));
    assert!(parameters(&config[..8]).is_none());
    assert!(parameters(&[0, 0, 1, 0, 0, 1]).is_none());
    assert!(parameters(&vec![0; MAX_CONFIG + 1]).is_none());
}

#[test]
fn camera_rotation_preserves_the_key_flag() {
    for turns in 0..4 {
        let mut bytes = packet(1, true);
        bytes[2] |= turns << 3;
        let Action::Decode(frame) = Stream::default().accept(bytes, Instant::now()) else {
            panic!("expected camera key frame")
        };
        assert_eq!(frame.turns(), turns);
        assert!(frame.key);
    }
}
