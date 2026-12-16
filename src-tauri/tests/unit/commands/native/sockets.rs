use super::batch_screen_frames;

#[test]
fn ipc_preserves_single_frames_and_never_drains_editor_or_readiness() {
    let first = vec![1, 8, 7];
    let ptr = first.as_ptr();
    let single = batch_screen_frames(first, || None).unwrap();
    assert_eq!(single.as_ptr(), ptr);
    for frame in [vec![0], vec![3], vec![4, 1], vec![1; 256 * 1024]] {
        assert_eq!(
            batch_screen_frames(frame.clone(), || panic!()).unwrap(),
            frame
        );
    }
}

#[test]
fn ipc_batches_only_available_screen_frames_in_order_with_bounded_work() {
    let mut frames = [Ok(vec![2, 3]), Ok(vec![1, 4])].into_iter();
    assert_eq!(
        batch_screen_frames(vec![1, 2], || frames.next()).unwrap(),
        [5, 0, 0, 0, 2, 1, 2, 0, 0, 0, 2, 2, 3, 0, 0, 0, 2, 1, 4]
    );
    let mut count = 0;
    let bytes = batch_screen_frames(vec![1], || {
        count += 1;
        Some(Ok(vec![2]))
    })
    .unwrap();
    assert_eq!(count, 7);
    assert_eq!(bytes.len(), 41);
    assert!(batch_screen_frames(vec![1], || Some(Err("closed".into()))).is_err());
}

#[test]
fn video_burst_leaves_room_for_in_flight_decoder_work() {
    let mut frames = [2, 1, 1, 2, 1, 1].into_iter();
    let batch = batch_screen_frames(vec![1], || frames.next().map(|tag| Ok(vec![tag]))).unwrap();
    assert_eq!(batch.len(), 1 + 6 * 5);
    assert_eq!(frames.next(), Some(1));
}
