use super::*;

#[test]
fn coalesced_reply_and_pairing_notification_are_each_available() {
    let mut stream = StreamInbox::default();
    let mut wire = ble::encode(ble::Channel::Nearby, b"reply").unwrap();
    wire.extend(ble::encode(ble::Channel::Nearby, b"pairing confirmation").unwrap());
    stream.push(&wire[..3]).unwrap();
    assert_eq!(stream.take(ble::Channel::Nearby), None);
    stream.push(&wire[3..]).unwrap();
    assert_eq!(
        stream.take(ble::Channel::Nearby).as_deref(),
        Some(b"reply".as_slice())
    );
    assert_eq!(
        stream.take(ble::Channel::Nearby).as_deref(),
        Some(b"pairing confirmation".as_slice())
    );
    assert_eq!(stream.take(ble::Channel::Nearby), None);
}
