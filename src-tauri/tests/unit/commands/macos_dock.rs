use super::{super::media_preview_pool::WARM_LABEL, should_list_window};

#[test]
fn dock_omits_only_the_unused_preview() {
    assert!(!should_list_window(WARM_LABEL, || false, || false));
    assert!(should_list_window(WARM_LABEL, || true, || false));
    assert!(should_list_window(WARM_LABEL, || false, || true));
}

#[test]
fn other_windows_keep_their_existing_dock_behavior() {
    let unexpected = || panic!("unneeded window query");
    assert!(should_list_window("main", unexpected, unexpected));
    assert!(should_list_window(
        "media-preview-123",
        unexpected,
        unexpected
    ));
    assert!(!should_list_window(
        "screen-capture-overlay-7",
        unexpected,
        unexpected
    ));
}
