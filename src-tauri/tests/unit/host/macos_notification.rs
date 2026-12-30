use super::*;

#[tokio::test]
async fn permission_callback_preserves_unset_denied_and_granted() {
    for (status, expected) in [(-1, None), (0, Some(false)), (1, Some(true))] {
        let result = start(|reply| reply.call((status, std::ptr::null()))).await;
        assert_eq!(result.unwrap().unwrap(), expected);
    }
}

#[tokio::test]
async fn notification_error_takes_priority_over_delivery_status() {
    let result = start(|reply| {
        let error = NSString::from_str("Notifications unavailable");
        reply.call((1, &*error));
    })
    .await;
    assert_eq!(result.unwrap().unwrap_err(), "Notifications unavailable");
}
