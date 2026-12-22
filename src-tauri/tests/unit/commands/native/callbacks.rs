use super::*;
use std::sync::Arc;
use tauri::ipc::InvokeResponseBody;

#[test]
fn callbacks_deliver_only_to_registered_channels_and_remove_closed_views() {
    let callbacks = HostCallbacks::default();
    let values = Arc::new(Mutex::new(Vec::<Value>::new()));
    let sink = values.clone();
    let channel = Channel::new(move |body| {
        let InvokeResponseBody::Json(json) = body else {
            panic!("JSON callback required")
        };
        sink.lock()
            .unwrap()
            .push(plain_libs::serde_json::from_str(&json).unwrap());
        Ok(())
    });
    callbacks
        .notifications
        .lock()
        .unwrap()
        .insert("view".into(), (1, channel));
    callbacks
        .deliver(
            "peerNotificationsChanged",
            &plain_libs::serde_json::json!({"revision":1}),
        )
        .unwrap();
    assert_eq!(
        values.lock().unwrap().as_slice(),
        &[plain_libs::serde_json::json!({"revision":1})]
    );
    assert!(callbacks.deliver("unknown", &Value::Null).is_err());
    callbacks.remove_view("view");
    callbacks
        .deliver(
            "peerNotificationsChanged",
            &plain_libs::serde_json::json!({"revision":2}),
        )
        .unwrap();
    assert_eq!(values.lock().unwrap().len(), 1);
}

#[test]
fn network_and_clipboard_callbacks_are_scoped_to_the_registered_view() {
    let callbacks = HostCallbacks::default();
    let values = Arc::new(Mutex::new(Vec::<Value>::new()));
    for (method, target) in [
        ("networkInterfacesChanged", &callbacks.network),
        ("peerClipboardChanged", &callbacks.clipboard),
    ] {
        let sink = values.clone();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("JSON callback required")
            };
            sink.lock()
                .unwrap()
                .push(plain_libs::serde_json::from_str(&json).unwrap());
            Ok(())
        });
        target.lock().unwrap().insert("view".into(), (1, channel));
        callbacks
            .deliver(method, &plain_libs::serde_json::json!({"method":method}))
            .unwrap();
    }
    assert_eq!(values.lock().unwrap().len(), 2);
    callbacks.remove_view("view");
    callbacks
        .deliver("networkInterfacesChanged", &Value::Null)
        .unwrap();
    callbacks
        .deliver("peerClipboardChanged", &Value::Null)
        .unwrap();
    assert_eq!(values.lock().unwrap().len(), 2);
}

#[test]
fn online_clients_replay_the_latest_snapshot_and_stop_delivery_to_closed_views() {
    let callbacks = HostCallbacks::default();
    callbacks
        .deliver(
            "onlineClientsChanged",
            &plain_libs::serde_json::json!({"clientIds":["706c6169-1295-84f7-9959-21fe29798997"]}),
        )
        .unwrap();
    let values = Arc::new(Mutex::new(Vec::<Value>::new()));
    let sink = values.clone();
    let channel = Channel::new(move |body| {
        let InvokeResponseBody::Json(json) = body else {
            panic!("JSON callback required")
        };
        sink.lock()
            .unwrap()
            .push(plain_libs::serde_json::from_str(&json).unwrap());
        Ok(())
    });
    callbacks
        .online_clients
        .lock()
        .unwrap()
        .register("main".into(), 1, channel)
        .unwrap();
    assert_eq!(
        values.lock().unwrap().as_slice(),
        &[plain_libs::serde_json::json!({"clientIds":["706c6169-1295-84f7-9959-21fe29798997"]})]
    );
    callbacks
        .deliver("onlineClientsChanged", &plain_libs::serde_json::json!({"clientIds":[]}))
        .unwrap();
    assert_eq!(
        values.lock().unwrap().last().unwrap(),
        &plain_libs::serde_json::json!({"clientIds":[]})
    );
    callbacks.remove_view("main");
    callbacks
        .deliver(
            "onlineClientsChanged",
            &plain_libs::serde_json::json!({"clientIds":["706c6169-91e1-8871-93a5-0b60cb96e6b8"]}),
        )
        .unwrap();
    assert_eq!(values.lock().unwrap().len(), 2);
    let cached = callbacks
        .online_clients
        .lock()
        .unwrap()
        .snapshot
        .clone()
        .unwrap();
    assert_eq!(cached.client_ids, vec!["706c6169-91e1-8871-93a5-0b60cb96e6b8"]);
    assert!(
        callbacks
            .deliver(
                "onlineClientsChanged",
                &plain_libs::serde_json::json!({"unexpected":true})
            )
            .is_err()
    );
    assert_eq!(
        callbacks
            .online_clients
            .lock()
            .unwrap()
            .snapshot
            .as_ref()
            .unwrap()
            .client_ids,
        vec!["706c6169-91e1-8871-93a5-0b60cb96e6b8"]
    );
}

#[test]
fn file_access_requires_a_live_local_settings_channel() {
    let callbacks = HostCallbacks::default();
    let calls = Arc::new(AtomicU64::new(0));
    let sink = calls.clone();
    let channel = Channel::new(move |_| {
        sink.fetch_add(1, Ordering::Relaxed);
        Ok(())
    });
    for (label, file_access) in [("remote", None), ("local", Some(channel))] {
        callbacks.login.lock().unwrap().insert(
            label.into(),
            LoginCallbacks {
                id: callbacks.id(),
                requested: Channel::new(|_| panic!()),
                closed: Channel::new(|_| panic!()),
                snapshot: Channel::new(|_| panic!()),
                file_access,
            },
        );
    }
    assert!(!callbacks.request_file_access("remote"));
    assert!(callbacks.request_file_access("local"));
    callbacks.remove_view("local");
    assert!(!callbacks.request_file_access("local"));
    assert_eq!(calls.load(Ordering::Relaxed), 1);
}

#[cfg(target_os = "macos")]
#[test]
fn http_activity_follows_server_without_registered_views() {
    let callbacks = HostCallbacks::default();
    let notify = |state| {
        callbacks
            .deliver("httpServerStatusChanged", &plain_libs::serde_json::json!({"state": state}))
            .unwrap();
    };
    let token = || {
        callbacks.http_activity.lock().unwrap().as_ref().map(|activity| objc2::rc::Retained::as_ptr(&activity.0))
    };
    for state in ["STOPPED", "ERROR"] {
        notify(state);
        assert!(token().is_none());
        notify("STARTED");
        let active = token().expect("running service must be responsive in the background");
        callbacks
            .http_status
            .lock()
            .unwrap()
            .insert("local".into(), (1, Channel::new(|_| Ok(()))));
        notify("STARTED");
        callbacks.remove_view("local");
        assert!(callbacks.http_status.lock().unwrap().is_empty());
        assert_eq!(token(), Some(active));
        notify(state);
        assert_eq!(token(), None);
    }
}
