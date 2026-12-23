use super::*;

#[test]
fn internet_websites_open_in_browser_instead_of_navigating_the_app() {
    for href in [
        "https://plainapp.app/docs",
        "http://example.org/path?key=value#section",
        "https://www.example.org.",
        "http://8.8.8.8/",
        "https://[2606:4700:4700::1111]/",
    ] {
        let url = Url::parse(href).unwrap();
        let mut opens = Vec::new();
        assert!(
            !allow_navigation(&url, |url| opens.push(url.clone())),
            "{href}"
        );
        assert_eq!(opens, [url], "{href}");
    }
}

#[test]
fn local_addresses_and_internal_routes_keep_the_default_navigation() {
    let private = Ipv4Addr::new(192, 168, 254, 254);
    for href in [
        format!("http://{private}/"),
        format!("http://[{}]/", private.to_ipv6_mapped()),
    ] {
        let url = Url::parse(&href).unwrap();
        assert!(allow_navigation(&url, |_| panic!(
            "unexpected browser open"
        )));
    }

    for href in [
        "tauri://localhost/notes",
        "http://tauri.localhost/notes",
        "http://localhost:4000/",
        "http://127.2.3.4:8080/",
        "http://10.1.2.3/",
        "https://172.16.2.3/",
        "http://169.254.2.1/",
        "http://100.100.2.1/",
        "http://[::1]:8080/",
        "http://[fc00::1]/",
        "http://[fe80::1]/",
        "http://smartbox.local:8080/",
        "http://smartbox.local.:8080/",
        "http://smartbox/",
        "http://smartbox.home.arpa/",
        "plain-resource://file/media",
        "http://plain-resource.file/media",
        "https://plain-resource.file/media",
        "blob:tauri://localhost/id",
        "mailto:help@localhost",
        "file:///local/test.txt",
    ] {
        let url = Url::parse(href).unwrap();
        assert!(
            allow_navigation(&url, |_| panic!("unexpected browser open: {href}")),
            "{href}"
        );
    }
}
