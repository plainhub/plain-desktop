use super::*;

#[test]
fn command_requires_the_native_about_window_and_exact_local_origin() {
    for url in [
        "tauri://localhost/about",
        "tauri://localhost/about?update",
        "http://tauri.localhost/about",
    ] {
        assert!(allowed_caller("about", &Url::parse(url).unwrap()));
        assert!(!allowed_caller("main", &Url::parse(url).unwrap()));
    }
    for url in [
        "https://d.plainapp.app/about",
        "tauri://localhost/other",
        "tauri://foreign/about",
        "http://tauri.localhost:4000/about",
    ] {
        assert!(!allowed_caller("about", &Url::parse(url).unwrap()));
    }
}

#[test]
fn release_version_is_strict_numeric_and_cannot_control_the_path() {
    assert!(stable_version("4.2.10").unwrap() > stable_version("4.2.9").unwrap());
    for value in ["4.0.1-beta", "4.00.1", "4.0", "4.0.0/../../x", "+4.0.1"] {
        assert!(stable_version(value).is_err());
    }
}

#[test]
fn auto_update_keeps_the_installed_bundle_format() {
    assert_eq!(
        supported_suffix("windows", "x86_64", BundleType::Msi),
        Some("windows.msi")
    );
    assert_eq!(
        supported_suffix("windows", "x86_64", BundleType::Nsis),
        Some("windows.exe")
    );
    assert_eq!(
        supported_suffix("macos", "aarch64", BundleType::App),
        Some("macos-aarch64.dmg")
    );
    assert_eq!(
        supported_suffix("macos", "x86_64", BundleType::App),
        Some("macos-x64.dmg")
    );
    assert_eq!(
        supported_suffix("linux", "x86_64", BundleType::AppImage),
        Some("linux.AppImage")
    );
    assert_eq!(supported_suffix("linux", "x86_64", BundleType::Deb), None);
    assert_eq!(supported_suffix("linux", "x86_64", BundleType::Rpm), None);
}

#[test]
fn altered_same_size_binary_fails_before_installing() {
    let directory = plain_libs::temporary::Builder::new().tempdir().unwrap();
    let path = directory.path().join("PlainApp-4.0.1-macos-aarch64.dmg");
    let expected = sha256_reader(&b"valid installer"[..]).unwrap();
    std::fs::write(&path, b"valid installer").unwrap();
    assert!(verify_package(&path, &expected).is_ok());
    std::fs::write(&path, b"other installer").unwrap();
    assert!(verify_package(&path, &expected).is_err());
}

#[test]
fn daily_check_restores_the_latest_release_until_core_considers_it_due() {
    let mut info = UpdateInfo {
        check_update_time: 100,
        ..Default::default()
    };
    let source = plain_rs::features::updates::Source {
        url: "https://example.test/latest".into(),
        page_url: "https://example.test/releases".into(),
        assets: vec![],
    };
    let release = plain_libs::serde_json::from_str(r#"{"tag_name":"v4.0.10"}"#).unwrap();
    info.latest_release = Some(plain_rs::features::updates::release_info(&release, &source).unwrap());
    let update = desktop_update(info.clone(), "4.0.9", "", 200);
    assert!(update.has_update);
    assert_eq!(update.latest_version.as_deref(), Some("4.0.10"));
    assert_eq!(update.url.as_deref(), Some("https://example.test/releases"));
    assert!(!plain_rs::features::updates::due(&info, true, update.next_check_at - 1));
    assert!(plain_rs::features::updates::due(&info, true, update.next_check_at));
    assert!(!desktop_update(info.clone(), "4.0.10", "", 200).has_update);
    assert!(!desktop_update(info, "4.0.9", "4.0.10", 200).has_update);
}

#[tokio::test]
async fn download_reports_package_bytes_only_with_known_length() {
    use std::io::{BufRead, BufReader};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use tauri::ipc::InvokeResponseBody;

    let client = plain_libs::protocols::http_client::builder()
        .no_proxy()
        .build()
        .unwrap();
    for known in [true, false] {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let url = format!("http://{}/package", listener.local_addr().unwrap());
        let (sent, received) = mpsc::channel();
        let (resume, wait) = mpsc::channel();
        let channel = Channel::new(move |body| {
            let InvokeResponseBody::Json(json) = body else {
                panic!("Expected JSON progress")
            };
            let value: Option<u8> = plain_libs::serde_json::from_str(&json).unwrap();
            sent.send(value).unwrap();
            if value == Some(25) {
                resume.send(()).unwrap();
            }
            Ok(())
        });
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            for line in BufReader::new(&socket).lines() {
                if line.unwrap().is_empty() {
                    break;
                }
            }
            let length = if known { "Content-Length: 4\r\n" } else { "" };
            write!(
                socket,
                "HTTP/1.1 200 OK\r\n{length}Connection: close\r\n\r\na"
            )
            .unwrap();
            if known {
                wait.recv_timeout(Duration::from_secs(5)).unwrap();
            }
            socket.write_all(b"bcd").unwrap();
        });
        let mut output = Vec::new();
        download(&client, &url, 4, &mut output, Some(&channel))
            .await
            .unwrap();
        server.join().unwrap();
        assert_eq!(output, b"abcd");
        let events = received.try_iter().collect::<Vec<_>>();
        if known {
            assert_eq!(events, [Some(0), Some(25), Some(100), None]);
        } else {
            assert!(events.is_empty());
        }
    }
}
