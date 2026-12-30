use super::*;

#[test]
fn notifications_preserve_payload_and_use_default_server_timeout() {
    let value = notification("PlainApp", "A \"title\"", "Line 1\nLine 2", Some("icon"));
    assert_eq!(value.type_().as_str(), "(susssasa{sv}i)");
    assert_eq!(value.child_value(2).str(), Some("icon"));
    assert_eq!(value.child_value(3).str(), Some("A \"title\""));
    assert_eq!(value.child_value(4).str(), Some("Line 1\nLine 2"));
    assert_eq!(value.child_value(7).get::<i32>(), Some(-1));
    assert_eq!(
        notification("PlainApp", "", "", None).child_value(2).str(),
        Some("PlainApp")
    );
}

#[test]
fn pipewire_descriptor_survives_the_dbus_reply() {
    use std::{
        io::{Read, Write},
        os::unix::net::UnixStream,
    };
    let (mut writer, reader) = UnixStream::pair().unwrap();
    let list = gio::UnixFDList::from_array([reader]);
    let mut received = UnixStream::from(descriptor(&list, 0).unwrap());
    drop(list);
    writer.write_all(b"ok").unwrap();
    let mut buffer = [0u8; 2];
    received.read_exact(&mut buffer).unwrap();
    assert_eq!(&buffer, b"ok");
}

fn session_bus(
    run: impl FnOnce(&gio::DBusConnection) + Send + 'static,
) -> Vec<(String, String, Variant)> {
    use std::sync::{Arc, Mutex};
    let context = glib::MainContext::new();
    context
        .with_thread_default(|| {
            let server = gio::DBusServer::new_sync(
                "unix:tmpdir=/tmp",
                gio::DBusServerFlags::AUTHENTICATION_REQUIRE_SAME_USER,
                &gio::dbus_generate_guid(),
                None,
                gio::Cancellable::NONE,
            )
            .unwrap();
            let calls = Arc::new(Mutex::new(Vec::new()));
            let observed = calls.clone();
            let connection = std::rc::Rc::new(std::cell::OnceCell::new());
            let keep = connection.clone();
            server.connect_new_connection(move |_, peer| {
                let log = observed.clone();
                peer.add_filter(move |bus, msg, incoming| {
                    if !incoming {
                        return Some(msg.clone());
                    }
                    let method = msg.member().unwrap().to_string();
                    let reply = msg.new_method_reply();
                    reply.set_sender(Some("org.freedesktop.DBus"));
                    match method.as_str() {
                        "Hello" => reply.set_body(&(":1.1",).to_variant()),
                        "GetNameOwner" => reply.set_body(&(":1.2",).to_variant()),
                        "RequestName" => reply.set_body(&(3u32,).to_variant()),
                        "Read" => {
                            reply.set_sender(Some(":1.2"));
                            reply.set_body(&(1u32.to_variant().to_variant(),).to_variant());
                        }
                        _ => {}
                    }
                    if !matches!(
                        method.as_str(),
                        "Hello" | "GetNameOwner" | "AddMatch" | "RemoveMatch"
                    ) {
                        log.lock().unwrap().push((
                            method.clone(),
                            msg.path().unwrap().to_string(),
                            msg.body().unwrap(),
                        ));
                    }
                    bus.send_message(&reply, gio::DBusSendMessageFlags::NONE)
                        .unwrap();
                    if method == "Read" {
                        for (key, code) in [("contrast", 1u32), ("color-scheme", 2)] {
                            let signal = gio::DBusMessage::new_signal(
                                "/org/freedesktop/portal/desktop",
                                "org.freedesktop.portal.Settings",
                                "SettingChanged",
                            );
                            signal.set_sender(Some(":1.2"));
                            signal.set_body(
                                &("org.freedesktop.appearance", key, code.to_variant())
                                    .to_variant(),
                            );
                            bus.send_message(&signal, gio::DBusSendMessageFlags::NONE)
                                .unwrap();
                        }
                    }
                    None
                });
                keep.set(peer.clone()).unwrap();
                true
            });
            server.start();
            let address = server.client_address().to_string();
            let (send, result) = oneshot::channel();
            let client = std::thread::spawn(move || {
                let bus = gio::DBusConnection::for_address_sync(
                    &address,
                    gio::DBusConnectionFlags::AUTHENTICATION_CLIENT
                        | gio::DBusConnectionFlags::MESSAGE_BUS_CONNECTION,
                    None,
                    gio::Cancellable::NONE,
                )
                .unwrap();
                glib::MainContext::new()
                    .with_thread_default(|| run(&bus))
                    .unwrap();
                send.send(()).unwrap();
            });
            let _ = context.block_on(result);
            client.join().unwrap();
            server.stop();
            std::mem::take(&mut *calls.lock().unwrap())
        })
        .unwrap()
}

#[test]
fn second_launch_sends_one_focus_request_without_queuing_for_the_name() {
    let calls = session_bus(|bus| {
        assert!(!register_instance(bus, "org.test.plain-app", || {}).unwrap());
    });
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0].0, "RequestName");
    assert_eq!(
        calls[0].2.get::<(String, u32)>(),
        Some(("org.test.plain-app.SingleInstance".into(), 4))
    );
    assert_eq!(calls[1].0, "ExecuteCallback");
    assert_eq!(calls[1].1, "/org/test/plain_app/SingleInstance");
    assert_eq!(calls[1].2.type_().as_str(), "(ass)");
}

#[test]
fn portal_reads_once_and_follows_the_color_scheme_by_signal() {
    let calls = session_bus(|bus| {
        let (send, result) = oneshot::channel();
        let send = std::cell::Cell::new(Some(send));
        let (_subscription, initial) = super::super::portal::watch_color_scheme(bus, move |dark| {
            if let Some(send) = send.take() {
                let _ = send.send(dark);
            }
        });
        assert_eq!(initial, Some(true));
        let changed = glib::MainContext::ref_thread_default().block_on(async {
            glib::future_with_timeout(std::time::Duration::from_secs(3), result).await
        });
        assert!(!changed.unwrap().unwrap());
    });
    assert_eq!(calls.len(), 1);
    assert_eq!(calls[0].0, "Read");
    assert_eq!(calls[0].1, "/org/freedesktop/portal/desktop");
    assert_eq!(
        calls[0].2,
        ("org.freedesktop.appearance", "color-scheme").to_variant()
    );
}

#[test]
fn reveal_escapes_file_uris_and_passes_a_descriptor_to_the_portal() {
    let value = file_uris(&["/tmp/a b#x".into(), "/tmp/文件".into()]);
    let (uris, startup) = value.get::<(Vec<String>, String)>().unwrap();
    assert_eq!(
        uris,
        ["file:///tmp/a%20b%23x", "file:///tmp/%E6%96%87%E4%BB%B6"]
    );
    assert!(startup.is_empty());
    let (socket, _peer) = std::os::unix::net::UnixStream::pair().unwrap();
    let message = open_directory(socket);
    assert_eq!(message.member().as_deref(), Some("OpenDirectory"));
    assert_eq!(message.signature(), "sha{sv}");
    assert_eq!(message.num_unix_fds(), 1);
    let list = message.unix_fd_list().unwrap();
    assert!(descriptor(&list, 0).is_ok());
    assert!(descriptor(&list, 1).is_err());
    assert!(descriptor(&list, -1).is_err());
}
