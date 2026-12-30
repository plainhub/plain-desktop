use block2::{DynBlock, RcBlock};
use objc2_foundation::NSString;
use std::sync::Mutex;
use tokio::sync::oneshot;

type Reply = DynBlock<dyn Fn(i32, *const NSString)>;

unsafe extern "C" {
    fn plain_notification_permission(ask: bool, reply: &Reply);
    fn plain_notification_send(title: &NSString, body: &NSString, reply: &Reply);
}

fn start(run: impl FnOnce(&Reply)) -> oneshot::Receiver<Result<Option<bool>, String>> {
    let (send, receive) = oneshot::channel();
    let send = Mutex::new(Some(send));
    let reply = RcBlock::new(move |status: i32, error: *const NSString| {
        let result = match unsafe { error.as_ref() } {
            Some(error) => Err(error.to_string()),
            None => Ok((status >= 0).then_some(status == 1)),
        };
        if let Some(send) = send.lock().unwrap().take() {
            let _ = send.send(result);
        }
    });
    run(&reply);
    receive
}

pub(crate) async fn permission(ask: bool) -> Result<Option<bool>, String> {
    start(|reply| unsafe { plain_notification_permission(ask, reply) })
        .await
        .map_err(|e| e.to_string())?
}

pub(crate) async fn send(title: &str, body: &str) -> Result<(), String> {
    start(|reply| unsafe {
        plain_notification_send(&NSString::from_str(title), &NSString::from_str(body), reply)
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(())
}

#[cfg(test)]
#[path = "../../tests/unit/host/macos_notification.rs"]
mod tests;
