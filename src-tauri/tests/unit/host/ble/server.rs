use super::*;
use plain_rs::features::discovery::nearby_wire::{DISCOVER_REQUEST, DiscoverReply};
use plain_server::server::ContentServer;
use std::time::Duration;

fn write_message(server: &Server, address: &str, id: u32, bytes: &[u8]) {
    for sequence in 0.. {
        let Some(frame) = ble::frame(bytes, id, false, sequence, 20).unwrap() else {
            break;
        };
        assert!(server.write(address, Characteristic::Nearby, &frame));
    }
}

async fn read_message(frames: &mut mpsc::UnboundedReceiver<Vec<u8>>, id: u32) -> Vec<u8> {
    let mut assembly = ble::Assembler::default();
    loop {
        let frame = tokio::time::timeout(Duration::from_secs(3), frames.recv())
            .await
            .expect("Bluetooth response timed out")
            .unwrap();
        assert!(frame.len() <= 20);
        let message = assembly.push(&frame).unwrap();
        assert_eq!(assembly.info(), u64::from(id) | (1 << 32));
        if let Some(message) = message {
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
    let (target, mut frames) = mpsc::unbounded_channel();
    let (other, mut unrelated) = mpsc::unbounded_channel();
    assert!(
        server.subscribe("first".into(), Characteristic::Nearby, 20, move |frame| {
            std::future::ready(target.send(frame).map_err(|error| error.to_string()))
        })
    );
    assert!(
        server.subscribe("second".into(), Characteristic::Nearby, 20, move |frame| {
            std::future::ready(other.send(frame).map_err(|error| error.to_string()))
        })
    );
    assert!(!server.pairing_notification("first", "pairing").unwrap());
    let request = ble::message(&[], DISCOVER_REQUEST.as_bytes()).unwrap();
    let frame = ble::frame(&request, 71, false, 0, 20).unwrap().unwrap();
    assert!(!server.write("unsubscribed", Characteristic::Nearby, &frame));
    let wrong_direction = ble::frame(&request, 71, true, 0, 20).unwrap().unwrap();
    assert!(!server.write("first", Characteristic::Nearby, &wrong_direction));
    write_message(&server, "first", 71, &request);
    let message = read_message(&mut frames, 71).await;
    let reply: DiscoverReply =
        plain_libs::serde_json::from_slice(ble::nearby_body(&message).unwrap()).unwrap();
    let identity: String = prefs
        .get(plain_rs::features::prefs::pref_keys::CLIENT_ID)
        .unwrap()
        .unwrap();
    assert_eq!(reply.id, identity);
    assert!(unrelated.try_recv().is_err());
    assert!(server.pairing_notification("first", "pairing").unwrap());
    let message = read_message(&mut frames, 71).await;
    assert_eq!(ble::nearby_body(&message).unwrap(), b"pairing");
    assert!(unrelated.try_recv().is_err());
    server.unsubscribe("first", Characteristic::Nearby);
    assert!(!server.write("first", Characteristic::Nearby, &frame));
    assert!(!server.pairing_notification("first", "pairing").unwrap());
    server.clear();
    core.shutdown().await;
}
