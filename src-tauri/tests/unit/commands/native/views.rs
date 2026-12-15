use super::*;

#[test]
fn reloading_one_view_closes_its_previous_requests_and_preserves_other_views() {
    let views = NativeViews::default();
    let old = views.scope("main");
    let other = views.scope("preview");
    views.replace("main", true).unwrap();
    let current = views.scope("main");
    assert!(old.is_closed());
    assert!(!current.is_closed());
    assert!(!other.is_closed());
    old.close();
    assert!(!current.is_closed());
    views.replace("main", false).unwrap();
    assert!(current.is_closed());
    assert!(!other.is_closed());
}

#[test]
fn a_queued_old_document_request_cannot_use_a_reloaded_or_other_view_scope() {
    let views = NativeViews::default();
    let old = views.scope("main");
    assert!(views.existing_scope("main", old.id()).is_ok());
    assert!(views.existing_scope("preview", old.id()).is_err());
    views.replace("main", true);
    assert!(views.existing_scope("main", old.id()).is_err());
    let fresh = views.scope("main");
    assert!(views.existing_scope("main", fresh.id()).is_ok());
    views.replace("main", false);
    assert!(views.existing_scope("main", fresh.id()).is_err());
}

#[test]
fn a_reload_waits_for_the_document_and_consumes_its_ready_signal_once() {
    let views = NativeViews::default();
    assert!(!views.defer_reload("main"));
    views.scope("main");
    assert!(views.defer_reload("main"));
    views.reload_ready.lock().unwrap().insert("main".into());
    assert!(!views.defer_reload("main"));
    assert!(views.defer_reload("main"));
    views.scope("preview");
    assert!(views.defer_reload("preview"));
}

#[test]
fn closing_a_view_cancels_only_its_own_download_channels() {
    let views = NativeViews::default();
    let main = views.scope("main");
    let other = views.scope("other");
    let first = DownloadControl::default();
    let second = DownloadControl::default();
    views.downloads.lock().unwrap().extend([
        ((main.id().into(), 7), first.clone()),
        ((other.id().into(), 7), second.clone()),
    ]);
    first.set(DownloadAction::Pause);
    assert!(views.defer_reload("main"));
    assert!(first.canceled());
    assert!(!second.canceled());
    assert_eq!(views.downloads.lock().unwrap().len(), 1);
    views.replace("other", false);
    assert!(second.canceled());
}
