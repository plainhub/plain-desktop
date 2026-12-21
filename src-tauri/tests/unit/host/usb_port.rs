use super::*;

#[test]
fn short_out_transfers_always_leave_a_short_packet() {
    assert_eq!(write_size(0, 512), 0);
    assert_eq!(write_size(14, 512), 14);
    assert_eq!(write_size(512, 512), 511);
    assert_eq!(write_size(1, 512), 1);
    assert_eq!(write_size(16 * 1024, 512), 16 * 1024);
    assert_eq!(write_size(64 * 1024, 512), 16 * 1024);
}

#[tokio::test]
async fn accepted_transfer_keeps_completion_until_flushed() {
    let (complete, transfer) = oneshot::channel();
    let mut pending = Some(transfer);
    let read = std::future::poll_fn(|cx| poll_transfer(&mut pending, cx));
    let finish = async { complete.send(Ok(vec![1, 2, 3])).unwrap() };
    let (result, _) = tokio::join!(read, finish);
    assert_eq!(result.unwrap(), [1, 2, 3]);
    assert!(pending.is_none());
}

#[test]
fn bulk_completion_rejects_partial_writes_and_overruns() {
    assert_eq!(complete(true, vec![1, 2, 0], 2).unwrap(), [1, 2]);
    assert!(complete(true, vec![0; 16], 17).is_err());
    assert!(complete(false, vec![1, 2], 1).is_err());
    assert!(complete(false, vec![1, 2], 2).unwrap().is_empty());
}
