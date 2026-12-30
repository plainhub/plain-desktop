use super::*;

#[test]
fn external_links_are_limited_to_default_schemes_and_exact_settings() {
    for url in [
        "https://example.test/a",
        "http://localhost",
        "mailto:?subject=Test",
        "tel:123",
    ] {
        assert!(allowed_url(url, std::iter::empty()));
    }
    let pattern = "x-apple.systempreferences:com.apple.ExtensionsPreferences[?]extensionPointIdentifier=com.apple.system_extension.cmio.extension-point";
    let settings = ["ms-settings:sound", pattern];
    assert!(allowed_url(
        &pattern.replace("[?]", "?"),
        settings.into_iter()
    ));
    for url in [
        "javascript:alert(1)",
        "file:///tmp/tool",
        "https://example.test/\0",
        "ms-settings:sound-extra",
        "ms-settings:bluetooth",
    ] {
        assert!(!allowed_url(url, settings.into_iter()));
    }
    assert!(!allowed_url("ms-settings:sound", std::iter::empty()));
}

#[test]
fn invalid_reveal_requests_never_reach_the_system_file_manager() {
    for paths in [
        vec![],
        vec![PathBuf::from("relative")],
        vec![PathBuf::from("/a\0b")],
    ] {
        assert!(tauri::async_runtime::block_on(reveal_item_in_dir(paths)).is_err());
    }
}
