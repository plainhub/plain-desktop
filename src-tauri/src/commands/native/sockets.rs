use super::{NativeTarget, views::NativeViews};
use plain_server::{
    native::sockets::{MAX_SOCKET_CONTROL_BYTES, SocketKind, SocketSession},
    server::ContentServer,
};
use std::sync::Arc;
use tauri::{State, WebviewWindow};

pub(super) fn session(
    window: &WebviewWindow,
    views: &NativeViews,
    core: &ContentServer,
    scope: &str,
    handle: &str,
) -> Result<Arc<SocketSession>, String> {
    views.existing_scope(window.label(), scope)?;
    let session = core
        .native_sockets()
        .and_then(|s| s.session(handle))
        .inspect_err(|_| views.screens.close(scope, handle))?;
    if session.scope_id() != scope {
        return Err("Socket view mismatch".into());
    }
    Ok(session)
}

// NativeSockets::open spawns a Tokio task. Dispatch on Tauri's runtime
// because the WebView's synchronous IPC thread has no Tokio context.
#[tauri::command]
pub async fn native_socket_open(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    core: State<'_, Arc<ContentServer>>,
    scope: String,
    target: NativeTarget,
    kind: SocketKind,
    camera_id: Option<String>,
) -> Result<String, String> {
    let scope = views.existing_scope(window.label(), &scope)?;
    let peer = match target {
        NativeTarget::Local {} => None,
        NativeTarget::Peer { peer_id } => Some(peer_id),
    };
    let handle = core
        .native_sockets()?
        .open_session(kind, peer, scope.clone(), camera_id)?;
    if matches!(kind, SocketKind::Screen | SocketKind::Camera) {
        views.screens.register(scope.id(), &handle);
        if scope.is_closed() {
            views.screens.close(scope.id(), &handle);
        }
    }
    Ok(handle)
}

#[tauri::command]
pub async fn native_socket_read(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    core: State<'_, Arc<ContentServer>>,
    scope: String,
    handle: String,
) -> Result<tauri::ipc::Response, String> {
    let socket = session(&window, &views, &core, &scope, &handle)?;
    let screen = views.screens.slot(&handle);
    let first = loop {
        let frame = socket
            .read()
            .await
            .inspect_err(|_| views.screens.close(&scope, &handle))?;
        let Some(slot) = &screen else { break frame };
        if let Some(frame) = slot.route(frame) {
            break frame;
        }
    };
    if screen.as_ref().is_some_and(|slot| slot.active()) {
        return Ok(tauri::ipc::Response::new(first));
    }
    let bytes = batch_screen_frames(first, || {
        // Poll only data already available. Waiting here adds a frame of latency.
        let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
        match std::pin::pin!(socket.read()).poll(&mut cx) {
            std::task::Poll::Ready(value) => Some(value),
            std::task::Poll::Pending => None,
        }
    })
    .inspect_err(|_| views.screens.close(&scope, &handle))?;
    Ok(tauri::ipc::Response::new(bytes))
}

fn batch_screen_frames(
    first: Vec<u8>,
    mut next: impl FnMut() -> Option<Result<Vec<u8>, String>>,
) -> Result<Vec<u8>, String> {
    if !matches!(first.first(), Some(1 | 2)) || first.len() >= 256 * 1024 {
        return Ok(first);
    }
    let Some(second) = next().transpose()? else {
        return Ok(first);
    };
    // Tag 5 carries length-prefixed screen events in network byte order.
    let mut batch = Vec::with_capacity(9 + first.len() + second.len());
    batch.push(5);
    let append = |out: &mut Vec<u8>, frame: &[u8]| {
        out.extend_from_slice(&(frame.len() as u32).to_be_bytes());
        out.extend_from_slice(frame);
    };
    append(&mut batch, &first);
    append(&mut batch, &second);
    // Leave room in the WebCodecs queue for frames already being decoded.
    // Audio does not use video decoder slots.
    let mut video_count = usize::from(first[0] == 1) + usize::from(second.first() == Some(&1));
    for _ in 2..8 {
        if video_count >= 4 || batch.len() >= 256 * 1024 {
            break;
        }
        let Some(frame) = next().transpose()? else {
            break;
        };
        video_count += usize::from(frame.first() == Some(&1));
        append(&mut batch, &frame);
    }
    Ok(batch)
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/sockets.rs"]
mod tests;

#[tauri::command]
pub async fn native_socket_send(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    core: State<'_, Arc<ContentServer>>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let scope = request
        .headers()
        .get("x-plain-native-scope")
        .and_then(|v| v.to_str().ok())
        .ok_or("Native request scope required")?;
    let handle = request
        .headers()
        .get("x-plain-socket-handle")
        .and_then(|v| v.to_str().ok())
        .ok_or("Socket handle required")?;
    let session = session(&window, &views, &core, scope, handle)?;
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes)
            if !bytes.is_empty() && bytes.len() <= MAX_SOCKET_CONTROL_BYTES =>
        {
            bytes.clone()
        }
        _ => return Err("Invalid socket control bytes".into()),
    };
    session.send(bytes).await
}

#[tauri::command]
pub fn native_socket_close(
    window: WebviewWindow,
    views: State<'_, NativeViews>,
    core: State<'_, Arc<ContentServer>>,
    scope: String,
    handle: String,
) -> Result<(), String> {
    let socket = session(&window, &views, &core, &scope, &handle)?;
    views.screens.close(&scope, &handle);
    socket.close();
    Ok(())
}
