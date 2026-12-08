use super::*;
use plain_rs::features::discovery::nearby_wire::{DISCOVER_REQUEST, DiscoverReply};
use plain_rs::infrastructure::protocols::ble;
use plain_server::server::ContentServer;
use std::time::Duration;

fn push_split(server: &Server, address: &str, bytes: &[u8]) {
    let mid = bytes.len() / 2;
    assert!(server.push(address, &bytes[..mid]));
    assert!(server.push(address, &bytes[mid..]));
}

async fn read_payload(frames: &mut mpsc::Receiver<Vec<u8>>) -> (ble::Channel, Vec<u8>) {
    let mut decoder = ble::Decoder::default();
    loop {
        let bytes = tokio::time::timeout(Duration::from_secs(3), frames.recv())
            .await
            .expect("Bluetooth response timed out")
            .unwrap();
        let mut messages = decoder.push(&bytes).unwrap();
        if let Some(message) = messages.pop() {
            assert!(messages.is_empty());
            return message;
        }
    }
}

#[tokio::test]
async fn nearby_write_returns_the_real_discovery_reply_only_to_the_writing_central() {
    let directory = plain_libs::temporary::tempdir().unwrap();
    let prefs = std::sync::Arc::new(
        plain_rs::features::prefs::Prefs::load(&directory.path().join("test.json")).unwrap(),
    );
    let core = ContentServer::start(
        directory.path(),
        &plain_libs::utils::base64::base64_encode(&[3; 32]),
        prefs.clone(),
    )
    .unwrap();
    let server = Server::new(core.native_management().unwrap());
    let (first, _frames) = mpsc::channel(4);
    let (second, mut unrelated) = mpsc::channel(4);
    assert!(server.attach("first".into(), first));
    assert!(server.attach("second".into(), second));
    assert!(!server.pairing_notification("first", "pairing").unwrap());
    let request = ble::nearby_message(&[], DISCOVER_REQUEST.as_bytes()).unwrap();
    let encoded = ble::encode(ble::Channel::Nearby, &request).unwrap();
    assert!(!server.push("unattached", &encoded));
    assert!(!server.push("first", &[9, 0, 0, 0, 1]));
    let (sender, mut frames) = mpsc::channel(4);
    let obsolete = sender.clone();
    assert!(server.attach("first".into(), sender));
    let (sender, mut frames_after_reconnect) = mpsc::channel(4);
    assert!(server.attach("first".into(), sender));
    assert!(!server.push_from("first", Some(&obsolete), &encoded));
    server.detach_from("first", &obsolete);
    assert!(frames.try_recv().is_err());
    let frames = &mut frames_after_reconnect;
    push_split(&server, "first", &encoded);
    let (channel, message) = read_payload(frames).await;
    assert_eq!(channel, ble::Channel::Nearby);
    let reply: DiscoverReply =
        plain_libs::serde_json::from_slice(ble::nearby_body(&message).unwrap()).unwrap();
    let identity: String = prefs
        .get(plain_rs::features::prefs::pref_keys::CLIENT_ID)
        .unwrap()
        .unwrap();
    assert_eq!(reply.id, identity);
    assert!(unrelated.try_recv().is_err());
    assert!(server.pairing_notification("first", "pairing").unwrap());
    let (channel, message) = read_payload(frames).await;
    assert_eq!(channel, ble::Channel::Nearby);
    assert_eq!(ble::nearby_body(&message).unwrap(), b"pairing");
    assert!(unrelated.try_recv().is_err());
    server.detach("first");
    assert!(!server.push("first", &encoded));
    assert!(!server.pairing_notification("first", "pairing").unwrap());
    server.clear();
}

#[tokio::test]
async fn gatt_reuses_existing_fragment_envelope_and_targets_one_subscriber() {
    let directory = plain_libs::temporary::tempdir().unwrap();
    let prefs = std::sync::Arc::new(
        plain_rs::features::prefs::Prefs::load(&directory.path().join("test.json")).unwrap(),
    );
    let core = ContentServer::start(
        directory.path(),
        &plain_libs::utils::base64::base64_encode(&[3; 32]),
        prefs,
    )
    .unwrap();
    let server = Server::new(core.native_management().unwrap());
    let (desired, mut frames) = mpsc::channel(2);
    let (other, mut unrelated) = mpsc::channel(2);
    for (address, sender) in [("first", desired), ("second", other)] {
        assert!(
            server.subscribe(address.into(), Characteristic::Nearby, 20, move |frame| {
                let sender = sender.clone();
                async move { sender.send(frame).await.map_err(|error| error.to_string()) }
            })
        );
    }
    let request = ble::nearby_message(&[], DISCOVER_REQUEST.as_bytes()).unwrap();
    for sequence in 0.. {
        let Some(frame) = ble::frame(&request, 42, sequence, 20).unwrap() else {
            break;
        };
        assert!(server.write("first", Characteristic::Nearby, &frame));
    }
    let (outgoing, mut stream_frames) = mpsc::channel(2);
    assert!(server.attach("first".into(), outgoing));
    let unrelated_http = ble::HttpRequest::new("GET", "/not-forwarded", Vec::new())
        .encode()
        .unwrap();
    assert!(server.push(
        "first",
        &ble::encode(ble::Channel::Http, &unrelated_http).unwrap()
    ));
    let (channel, reply) = read_payload(&mut stream_frames).await;
    assert_eq!(channel, ble::Channel::Http);
    assert_eq!(ble::HttpResponse::decode(&reply).unwrap().status, 404);
    let mut decoder = ble::Assembler::default();
    let mut pieces = 0;
    let message = loop {
        let frame = tokio::time::timeout(Duration::from_secs(3), frames.recv())
            .await
            .unwrap()
            .unwrap();
        pieces += 1;
        let result = decoder.push(&frame).unwrap();
        assert_eq!(decoder.info(), 42);
        if let Some(message) = result {
            break message;
        }
    };
    let _: DiscoverReply =
        plain_libs::serde_json::from_slice(ble::nearby_body(&message).unwrap()).unwrap();
    assert!(pieces > 1);
    assert!(unrelated.try_recv().is_err());
    // An HTTP-only L2CAP connection must not capture the GATT pairing reply.
    assert!(server.pairing_notification("first", "pairing").unwrap());
    let message = loop {
        let frame = tokio::time::timeout(Duration::from_secs(3), frames.recv())
            .await
            .unwrap()
            .unwrap();
        let result = decoder.push(&frame).unwrap();
        assert_eq!(decoder.info(), 42);
        if let Some(message) = result {
            break message;
        }
    };
    assert_eq!(ble::nearby_body(&message).unwrap(), b"pairing");
    assert!(stream_frames.try_recv().is_err());
    server.unsubscribe("first", Characteristic::Nearby);
    assert!(!server.pairing_notification("first", "closed").unwrap());
}
