use super::*;
use plain_rs::features::discovery::nearby_wire::{DISCOVER_REQUEST, DiscoverReply};
use plain_rs::infrastructure::protocols::ble;
use plain_server::server::ContentServer;
use std::time::Duration;

fn push_split(server: &Server, generation: u64, bytes: &[u8]) {
    let mid = bytes.len() / 2;
    assert!(server.push(generation, &bytes[..mid]));
    assert!(server.push(generation, &bytes[mid..]));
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
            let ble::StreamFrame::Legacy(channel, payload) = message else {
                panic!("Unexpected duplex frame");
            };
            return (channel, payload);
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
    let first = server.attach("first".into(), first).unwrap();
    server.attach("second".into(), second).unwrap();
    assert!(!server.pairing_notification("first", "pairing").unwrap());
    let request = ble::nearby_message(&[], DISCOVER_REQUEST.as_bytes()).unwrap();
    let encoded = ble::encode(ble::Channel::Nearby, &request).unwrap();
    assert!(!server.push(0, &encoded));
    assert!(!server.push(first, &[9, 0, 0, 0, 1]));
    let (sender, mut frames) = mpsc::channel(4);
    let obsolete = server.attach("first".into(), sender).unwrap();
    let (sender, mut frames_after_reconnect) = mpsc::channel(4);
    let current = server.attach("first".into(), sender).unwrap();
    assert!(!server.push(obsolete, &encoded));
    server.detach(obsolete);
    assert!(frames.try_recv().is_err());
    let frames = &mut frames_after_reconnect;
    push_split(&server, current, &encoded);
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
    server.detach(current);
    assert!(!server.push(current, &encoded));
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
    let generation = server.attach("first".into(), outgoing).unwrap();
    let unrelated_http = ble::HttpRequest::new("GET", "/not-forwarded", Vec::new())
        .encode()
        .unwrap();
    assert!(server.push(
        generation,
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

fn fixture_server() -> (impl Drop, ContentServer, std::sync::Arc<Server>) {
    let dir = plain_libs::temporary::tempdir().unwrap();
    let prefs = std::sync::Arc::new(
        plain_rs::features::prefs::Prefs::load(&dir.path().join("test.json")).unwrap(),
    );
    let core = ContentServer::start(
        dir.path(),
        &plain_libs::utils::base64::base64_encode(&[3; 32]),
        prefs,
    )
    .unwrap();
    let server = std::sync::Arc::new(Server::new(core.native_management().unwrap()));
    (dir, core, server)
}

async fn read_duplex(frames: &mut mpsc::Receiver<Vec<u8>>) -> ble::DuplexFrame {
    let bytes = tokio::time::timeout(Duration::from_secs(3), frames.recv())
        .await
        .expect("Bluetooth duplex response timed out")
        .unwrap();
    let mut messages = ble::Decoder::default().push(&bytes).unwrap();
    let Some(ble::StreamFrame::Duplex(frame)) = messages.pop() else {
        panic!("Expected duplex frame");
    };
    assert!(messages.is_empty());
    frame
}

fn response(id: u32, bytes: &[u8]) -> Vec<u8> {
    ble::DuplexFrame::encode(ble::DuplexDirection::Response, id, bytes).unwrap()
}

fn begin(
    server: &std::sync::Arc<Server>,
    generation: u64,
    payload: Vec<u8>,
) -> tokio::task::JoinHandle<Result<Vec<u8>, String>> {
    let server = server.clone();
    tokio::spawn(async move {
        server
            .exchange(generation, "paired-peer", &payload, false)
            .await
    })
}

fn peer_query(id: &str) -> Vec<u8> {
    // The host treats the body as opaque. Core authentication is tested in plain-core.
    ble::HttpRequest::new("POST", "/peer_graphql", vec![0; 32])
        .header("c-id", id)
        .encode()
        .unwrap()
}

#[tokio::test]
async fn duplex_routes_responses_to_pending_requests_and_never_binds_discovery_identity() {
    let (_dir, _core, server) = fixture_server();
    let (sender, mut frames) = mpsc::channel(4);
    let generation = server
        .attach_outbound(
            "controller-address".into(),
            "paired-peer".into(),
            sender,
            ble::Decoder::default(),
        )
        .unwrap();
    assert!(server.confirm(generation, "other-peer").is_err());
    assert!(
        server
            .exchange(generation, "paired-peer", &peer_query("local-client"), true)
            .await
            .is_err()
    );
    let initial = begin(&server, generation, peer_query("local-client"));
    let initial_frame = read_duplex(&mut frames).await;
    assert_eq!(initial_frame.direction, ble::DuplexDirection::Request);
    assert_eq!(initial_frame.id, 1);
    assert!(server.push(generation, &response(123, b"unrelated")));
    assert!(server.push(generation, &response(1, b"verified elsewhere")));
    assert_eq!(initial.await.unwrap().unwrap(), b"verified elsewhere");
    // Core has now verified the signed response and confirms the exact connection.
    server.confirm(generation, "paired-peer").unwrap();
    assert_eq!(server.connection("paired-peer"), Some(generation));

    let first = begin(&server, generation, peer_query("local-client"));
    let a = read_duplex(&mut frames).await;
    let second = begin(&server, generation, peer_query("local-client"));
    let b = read_duplex(&mut frames).await;
    assert_ne!(a.id, b.id);

    let unrelated_request = ble::DuplexFrame::encode(
        ble::DuplexDirection::Request,
        a.id,
        &peer_query("unrelated-peer"),
    )
    .unwrap();
    assert!(server.push(generation, &unrelated_request));
    assert!(frames.try_recv().is_err());

    // Encrypted responses are opaque, including when their order differs from requests.
    let block = vec![0x82; 8192];
    let mut bytes = response(b.id, &block);
    bytes.extend(response(a.id, b"first"));
    bytes.extend(response(a.id, b"duplicate"));
    push_split(&server, generation, &bytes);
    assert_eq!(first.await.unwrap().unwrap(), b"first");
    assert_eq!(second.await.unwrap().unwrap(), block);
    assert_eq!(server.connection("paired-peer"), Some(generation));
    server.detach(generation);
    assert!(server.confirm(generation, "paired-peer").is_err());
    assert!(
        server
            .exchange(generation, "paired-peer", &peer_query("local-client"), true)
            .await
            .is_err()
    );
}

#[tokio::test]
async fn duplex_cancellation_disconnect_and_retirement_preserve_live_exchange() {
    let (_dir, _core, server) = fixture_server();
    let (sender, mut frames) = mpsc::channel(4);
    let generation = server
        .attach_outbound(
            "controller-address".into(),
            "paired-peer".into(),
            sender,
            ble::Decoder::default(),
        )
        .unwrap();

    let cancelled = begin(&server, generation, peer_query("local-client"));
    let cancelled_frame = read_duplex(&mut frames).await;
    cancelled.abort();
    assert!(cancelled.await.unwrap_err().is_cancelled());
    assert!(server.push(generation, &response(cancelled_frame.id, b"late")));

    let current = begin(&server, generation, peer_query("local-client"));
    let current_frame = read_duplex(&mut frames).await;
    assert_ne!(current_frame.id, cancelled_frame.id);
    let retire = tokio::spawn({
        let server = server.clone();
        async move { server.retire_outbound().await }
    });
    tokio::task::yield_now().await;
    assert!(!retire.is_finished());
    assert!(server.push(generation, &response(current_frame.id, b"current")));
    assert_eq!(current.await.unwrap().unwrap(), b"current");
    tokio::time::timeout(Duration::from_secs(3), retire)
        .await
        .unwrap()
        .unwrap();
    assert!(server.connection("paired-peer").is_none());

    let (sender, mut frames) = mpsc::channel(4);
    let replacement = server
        .attach_outbound(
            "controller-address".into(),
            "paired-peer".into(),
            sender,
            ble::Decoder::default(),
        )
        .unwrap();
    assert_ne!(replacement, generation);
    assert!(server.confirm(generation, "paired-peer").is_err());
    let pending = begin(&server, replacement, peer_query("local-client"));
    let _ = read_duplex(&mut frames).await;
    server.detach(generation);
    assert_eq!(server.connection("paired-peer"), Some(replacement));
    server.detach(replacement);
    assert!(pending.await.unwrap().is_err());
}

#[tokio::test]
async fn accepted_stream_discovery_is_not_authenticated() {
    let (_dir, _core, server) = fixture_server();
    let (sender, mut frames) = mpsc::channel(4);
    let generation = server.attach("controller-address".into(), sender).unwrap();
    let request = ble::nearby_message(&[], DISCOVER_REQUEST.as_bytes()).unwrap();
    assert!(server.push(
        generation,
        &ble::encode(ble::Channel::Nearby, &request).unwrap()
    ));
    let (_, message) = read_payload(&mut frames).await;
    let reply: DiscoverReply =
        plain_libs::serde_json::from_slice(ble::nearby_body(&message).unwrap()).unwrap();
    assert_eq!(reply.ble_stream_version, Some(ble::STREAM_VERSION));
    assert_eq!(server.connection(&reply.id), None);
    assert!(server.confirm(generation, &reply.id).is_err());
    assert!(server.connection("controller-address").is_none());
}

use plain_rs::features::chat::enums::{DeviceType, PeerStatus};
use plain_rs::infrastructure::db::{
    DPeer,
    chat_store::{SaveMode, messages, peers},
};
use plain_rs::infrastructure::transport::contract::{PeerDispatch, PeerTransport, peer_request};

struct StreamTransport {
    server: Arc<Server>,
    generation: u64,
    target: String,
}

impl PeerTransport for StreamTransport {
    async fn post(
        &self,
        _: &str,
        client_id: &str,
        channel_id: Option<&str>,
        body: &[u8],
    ) -> Result<Vec<u8>, String> {
        assert!(channel_id.is_none());
        let bytes = ble::HttpRequest::new("POST", "/peer_graphql", body.to_vec())
            .header("c-id", client_id)
            .encode()
            .unwrap();
        let reply = self
            .server
            .exchange(self.generation, &self.target, &bytes, false)
            .await?;
        let reply = ble::HttpResponse::decode(&reply).map_err(|error| error.to_string())?;
        assert_eq!(reply.status, 200);
        Ok(reply.body.to_vec())
    }
}

fn signed_fixture(
    id: &str,
) -> (
    plain_libs::temporary::TempDir,
    ContentServer,
    Vec<u8>,
    DPeer,
) {
    let dir = plain_libs::temporary::tempdir().unwrap();
    let prefs =
        Arc::new(plain_rs::features::prefs::Prefs::load(&dir.path().join("test.json")).unwrap());
    prefs.set("client_id", id).unwrap();
    let (keys, public_key) = plain_libs::crypto::ed25519_generate();
    prefs
        .set(
            "signature_private_key",
            plain_libs::utils::base64::base64_encode(&keys[..32]),
        )
        .unwrap();
    let core = ContentServer::start(
        dir.path(),
        &plain_libs::utils::base64::base64_encode(&[3; 32]),
        prefs,
    )
    .unwrap();
    let mut peer = DPeer::new(id, "Fixture", "192.0.2.1", Some(443), DeviceType::Computer);
    peer.status = PeerStatus::Paired;
    peer.key = plain_libs::utils::base64::base64_encode(&[7; 32]);
    peer.public_key = plain_libs::utils::base64::base64_encode(&public_key);
    (dir, core, keys.to_vec(), peer)
}

fn connect_test_stream(
    server: Arc<Server>,
    generation: u64,
    mut bytes: mpsc::Receiver<Vec<u8>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        while let Some(frame) = bytes.recv().await {
            if !server.push(generation, &frame) {
                break;
            }
        }
        server.detach(generation);
    })
}

async fn send_message(
    transport: &StreamTransport,
    remote: &DPeer,
    local: &DPeer,
    keys: &[u8],
    id: &str,
) {
    let payload = peer_request(
        "mutation Incoming($id:ID!,$content:ChatContentInput!) { createChatItem(id:$id,content:$content) { id fromId } }",
        plain_libs::serde_json::json!({
            "id": id, "content": {"message": {"format": "MARKDOWN", "items": [], "text": "Fixture"}}
        }),
    ).unwrap();
    let dispatch = PeerDispatch {
        peer: remote,
        client_id: &local.id,
        channel_id: "",
        key: &[7; 32],
        signing_key: keys,
    };
    transport.message(&dispatch, &payload).await.unwrap();
}

#[tokio::test]
async fn authenticated_accepted_stream_can_initiate_real_peer_messages_in_both_directions() {
    let (_a_dir, a_core, a_keys, a_peer) = signed_fixture("706c6169-0000-8000-8000-000000000001");
    let (_b_dir, b_core, b_keys, b_peer) = signed_fixture("706c6169-0000-8000-8000-000000000002");
    peers::save(&a_core.runtime().db, &[b_peer.clone()], SaveMode::Insert).unwrap();
    peers::save(&b_core.runtime().db, &[a_peer.clone()], SaveMode::Insert).unwrap();
    let a = Arc::new(Server::new(a_core.native_management().unwrap()));
    let b = Arc::new(Server::new(b_core.native_management().unwrap()));
    let (a_writer, a_wire) = mpsc::channel(4);
    let (b_writer, b_wire) = mpsc::channel(4);
    let a_generation = a.attach("physical-controller".into(), a_writer).unwrap();
    let b_generation = b
        .attach_outbound(
            "physical-peripheral".into(),
            a_peer.id.clone(),
            b_writer,
            ble::Decoder::default(),
        )
        .unwrap();
    let a_read = connect_test_stream(a.clone(), a_generation, b_wire);
    let b_read = connect_test_stream(b.clone(), b_generation, a_wire);
    let a_transport = StreamTransport {
        server: a.clone(),
        generation: a_generation,
        target: b_peer.id.clone(),
    };
    let b_transport = StreamTransport {
        server: b.clone(),
        generation: b_generation,
        target: a_peer.id.clone(),
    };
    let first = "01933aa4-5400-7a00-8000-000000000011";
    let second = "01933aa4-5400-7a00-8000-000000000012";
    let third = "01933aa4-5400-7a00-8000-000000000013";

    assert!(a.connection(&b_peer.id).is_none());
    tokio::time::timeout(Duration::from_secs(3), async {
        send_message(&b_transport, &a_peer, &b_peer, &b_keys, first).await;
        // The real signed inbound request registered the accepted live stream.
        assert_eq!(a.connection(&b_peer.id), Some(a_generation));
        // The shared PeerTransport verified the authenticated receipt before confirming.
        b.confirm(b_generation, &a_peer.id).unwrap();
        let ((), ()) = tokio::join!(
            send_message(&a_transport, &b_peer, &a_peer, &a_keys, second),
            send_message(&b_transport, &a_peer, &b_peer, &b_keys, third),
        );
    })
    .await
    .unwrap();

    for (core, id, from) in [
        (&a_core, first, &b_peer.id),
        (&b_core, second, &a_peer.id),
        (&a_core, third, &b_peer.id),
    ] {
        assert_eq!(
            messages::get(&core.runtime().db, id)
                .unwrap()
                .unwrap()
                .from_id,
            *from
        );
    }
    assert_eq!(a.connection(&b_peer.id), Some(a_generation));
    assert_eq!(b.connection(&a_peer.id), Some(b_generation));
    assert_eq!(a.sessions.lock().unwrap().len(), 1);
    assert_eq!(b.sessions.lock().unwrap().len(), 1);
    a.detach(a_generation);
    b.detach(b_generation);
    a_read.await.unwrap();
    b_read.await.unwrap();
}

#[tokio::test]
async fn duplicate_accepted_channel_does_not_replace_active_verified_stream() {
    let (_dir, _core, server) = fixture_server();
    let (sender, mut frames) = mpsc::channel(4);
    let generation = server.attach("controller-address".into(), sender).unwrap();
    {
        let mut sessions = server.sessions.lock().unwrap();
        let mut state = ble::DuplexState::default();
        state.bind_peer("paired-peer").unwrap();
        sessions.get_mut(&generation).unwrap().duplex = Some(state);
    }
    let active = begin(&server, generation, peer_query("local-client"));
    let frame = read_duplex(&mut frames).await;
    let (replacement, _) = mpsc::channel(4);
    assert!(
        server
            .attach("controller-address".into(), replacement)
            .is_none()
    );
    assert_eq!(server.connection("paired-peer"), Some(generation));
    assert!(server.push(generation, &response(frame.id, b"complete")));
    assert_eq!(active.await.unwrap().unwrap(), b"complete");
    let (replacement, _) = mpsc::channel(4);
    assert!(
        server
            .attach("controller-address".into(), replacement)
            .is_none()
    );
    server.detach(generation);
    let (replacement, _) = mpsc::channel(4);
    assert_ne!(
        server
            .attach("controller-address".into(), replacement)
            .unwrap(),
        generation
    );
}
