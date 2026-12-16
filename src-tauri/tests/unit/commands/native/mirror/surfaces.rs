use super::*;

#[test]
fn closing_a_scope_expires_pending_readers_only_for_its_own_handles() {
    let screens = Screens::default();
    screens.register("one", "a");
    screens.register("two", "b");
    let a = screens.slot("a").unwrap();
    screens.close("two", "a");
    assert!(screens.slot("a").is_some());
    assert_eq!(a.route(vec![1, 2]), Some(vec![1, 2]));
    screens.close_owner("one");
    assert!(screens.slot("a").is_none());
    assert!(a.route(vec![1, 2]).is_none());
    assert!(screens.slot("b").is_some());
    screens.close("two", "b");
    assert!(screens.slot("b").is_none());
}

#[test]
fn layout_is_restricted_to_normalized_viewport() {
    let r = Rect {
        x: 0.3,
        y: 0.2,
        width: 0.7,
        height: 0.8,
    };
    assert!(r.valid());
    assert!(
        !Rect {
            width: f64::NAN,
            ..r
        }
        .valid()
    );
    assert!(!Rect { height: 0., ..r }.valid());
    assert!(!Rect { x: -0.1, ..r }.valid());
    assert!(!Rect { y: 0.5, ..r }.valid());
}
