use crate::native_resource_protocol::{RESOURCE_HOST, RESOURCE_SCHEME};
use std::net::{IpAddr, Ipv4Addr};
use tauri::{AppHandle, Runtime, Url, WebviewWindowBuilder, webview::NewWindowResponse};
use tauri_plugin_opener::OpenerExt;

fn local_v4(ip: Ipv4Addr) -> bool {
    let [first, second, _, _] = ip.octets();
    ip.is_private()
        || ip.is_loopback()
        || ip.is_link_local()
        || ip.is_unspecified()
        || ip.is_broadcast()
        || ip.is_multicast()
        || (first == 100 && (64..=127).contains(&second))
}

fn is_internet_website(url: &Url) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_end_matches('.');
    // Windows maps the registered native resource scheme to an HTTP host.
    if host.split_once('.') == Some((RESOURCE_SCHEME, RESOURCE_HOST)) {
        return false;
    }
    match host.trim_matches(['[', ']']).parse::<IpAddr>() {
        Ok(IpAddr::V4(ip)) => !local_v4(ip),
        Ok(IpAddr::V6(ip)) => {
            if let Some(ip) = ip.to_ipv4_mapped() {
                return !local_v4(ip);
            }
            !(ip.is_loopback()
                || ip.is_unspecified()
                || ip.is_unique_local()
                || ip.is_unicast_link_local()
                || ip.is_multicast())
        }
        Err(_) => {
            host.contains('.')
                && !host.ends_with(".local")
                && !host.ends_with(".localhost")
                && host != "home.arpa"
                && !host.ends_with(".home.arpa")
        }
    }
}

fn allow_navigation(url: &Url, open_browser: impl FnOnce(&Url)) -> bool {
    if !is_internet_website(url) {
        return true;
    }
    open_browser(url);
    false
}

fn open_browser<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(error) = app.opener().open_url(url.as_str(), None::<&str>) {
        log::error!("Opening website in the default browser failed: {error}");
    }
}

pub(crate) fn configure<'a, R: Runtime>(
    builder: WebviewWindowBuilder<'a, R, AppHandle<R>>,
    app: &AppHandle<R>,
) -> WebviewWindowBuilder<'a, R, AppHandle<R>> {
    let navigation_app = app.clone();
    let new_window_app = app.clone();
    builder
        .on_navigation(move |url| allow_navigation(url, |url| open_browser(&navigation_app, url)))
        .on_new_window(move |url, _| {
            if allow_navigation(&url, |url| open_browser(&new_window_app, url)) {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        })
}

#[cfg(test)]
#[path = "../tests/unit/internet_links.rs"]
mod tests;
