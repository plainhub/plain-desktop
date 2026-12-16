use plain_rs::features::services::files::remote_cache::{DownloadAction, DownloadControl};
use plain_rs::infrastructure::host::request_scope::NativeRequestScope;
use plain_server::server::ContentServer;
use std::{
    collections::{HashMap, HashSet},
    sync::{Arc, Mutex},
};
use tauri::Manager;

#[derive(Default)]
pub struct NativeViews {
    pub(super) screens: super::mirror::Screens,
    pub(super) downloads: Mutex<HashMap<(String, u32), DownloadControl>>,
    scopes: Mutex<HashMap<String, NativeRequestScope>>,
    reload_ready: Mutex<HashSet<String>>,
}

impl NativeViews {
    pub fn defer_reload(&self, label: &str) -> bool {
        let scopes = self.scopes.lock().unwrap();
        let Some(scope) = scopes.get(label) else {
            return false;
        };
        if self.reload_ready.lock().unwrap().remove(label) {
            return false;
        }
        self.cancel_downloads(scope);
        true
    }

    fn cancel_downloads(&self, scope: &NativeRequestScope) {
        self.downloads.lock().unwrap().retain(|(owner, _), control| {
            if owner != scope.id() {
                return true;
            }
            control.set(DownloadAction::Cancel);
            false
        });
    }

    pub fn scope(&self, label: &str) -> NativeRequestScope {
        self.scopes
            .lock()
            .unwrap()
            .entry(label.into())
            .or_default()
            .clone()
    }

    pub fn existing_scope(&self, label: &str, id: &str) -> Result<NativeRequestScope, String> {
        self.scopes
            .lock()
            .unwrap()
            .get(label)
            .filter(|scope| scope.id() == id && !scope.is_closed())
            .cloned()
            .ok_or_else(|| "Native request scope closed".into())
    }

    fn replace(&self, label: &str, reset: bool) -> Option<NativeRequestScope> {
        let mut scopes = self.scopes.lock().unwrap();
        self.reload_ready.lock().unwrap().remove(label);
        let previous = scopes.remove(label);
        if let Some(scope) = &previous {
            scope.close();
            self.screens.close_owner(scope.id());
            self.cancel_downloads(scope);
        }
        if reset {
            scopes.insert(label.into(), NativeRequestScope::default());
        }
        previous
    }
}

#[tauri::command]
pub fn native_reload_ready(window: tauri::WebviewWindow, views: tauri::State<'_, NativeViews>) {
    views.reload_ready.lock().unwrap().insert(window.label().into());
}

pub fn page_changed<R: tauri::Runtime>(app: &tauri::AppHandle<R>, label: &str, reset: bool) {
    if let Some(callbacks) = app.try_state::<super::callbacks::HostCallbacks>() {
        callbacks.remove_view(label);
    }
    let Some(views) = app.try_state::<NativeViews>() else {
        return;
    };
    let Some(previous) = views.replace(label, reset) else {
        return;
    };
    if let Some(resources) =
        app.try_state::<Arc<crate::native_resource_protocol::ResourceRegistry>>()
    {
        resources.close_owner(previous.id());
    }
    if let Some(writers) = app.try_state::<super::uploads::UploadWriters>() {
        writers.abort_owner(previous.id());
    }
    let Some(core) = app.try_state::<Arc<ContentServer>>() else {
        return;
    };
    let core = core.inner().clone();
    tauri::async_runtime::spawn(async move {
        if let Err(error) = core.close_native_scope(&previous).await {
            log::warn!("Native view cleanup: {error}");
        }
    });
}

#[cfg(test)]
#[path = "../../../tests/unit/commands/native/views.rs"]
mod tests;
