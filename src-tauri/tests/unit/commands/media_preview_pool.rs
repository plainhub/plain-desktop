use super::{prewarm, validate_preview_path};

#[test]
fn only_opens_local_or_peer_preview_pages() {
    let id = "706c6169-f45a-86eb-9c88-7d09ffcfff20";
    assert!(validate_preview_path("/media-preview?name=IMG+1.png").is_ok());
    assert!(validate_preview_path(&format!("/{id}/media-preview?name=IMG+1.png")).is_ok());
    assert!(validate_preview_path(&format!("/{id}/terminal")).is_err());
    assert!(validate_preview_path("/not-a-device/media-preview").is_err());
    assert!(validate_preview_path("https://example.invalid/media-preview").is_err());
}

#[test]
fn only_builds_a_hidden_preview_when_it_will_not_interrupt_voiceover() {
    for voice_over in [true, false] {
        let mut builds = 0;
        prewarm(voice_over, || {
            builds += 1;
            Ok(())
        });
        assert_eq!(builds, usize::from(!voice_over));
    }
}
