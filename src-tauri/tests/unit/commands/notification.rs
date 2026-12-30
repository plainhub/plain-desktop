use super::*;

#[tokio::test]
async fn unbundled_desktop_queries_and_requests_are_consistent() {
    assert_eq!(is_permission_granted().await.unwrap(), Some(true));
    assert_eq!(request_permission().await.unwrap(), "granted");
}

#[cfg(target_os = "windows")]
#[test]
fn toast_uses_text_nodes_for_untrusted_content() {
    let options = Options {
        title: "A < B".into(),
        body: Some("A & B".into()),
    };
    let xml = toast_document(&options)
        .unwrap()
        .GetXml()
        .unwrap()
        .to_string();
    assert!(xml.contains("A &lt; B"));
    assert!(xml.contains("A &amp; B"));
}
