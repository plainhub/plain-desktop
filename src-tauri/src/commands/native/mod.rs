pub mod callbacks;
pub mod graphql;
pub mod management;
pub mod resources;
pub mod sockets;
pub mod mirror;
pub mod input;
pub mod speaker;
pub mod uploads;
pub mod views;

#[derive(Debug, serde::Deserialize, PartialEq, Eq)]
#[serde(
    tag = "kind",
    rename_all = "SCREAMING_SNAKE_CASE",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum NativeTarget {
    Local {},
    Peer { peer_id: String },
}

#[cfg(target_os = "linux")]
mod linux_hardware;
#[cfg(target_os = "windows")]
mod windows_hardware;
#[cfg(target_os = "windows")]
mod windows_microphone;

#[cfg(target_os = "windows")]
mod windows_avc;
#[cfg(target_os = "windows")]
mod windows_camera;

#[cfg(target_os = "macos")]
pub mod usb;

#[cfg(all(test, not(target_os = "windows")))]
#[path = "windows_hardware/driver.rs"]
mod windows_driver_tests;
