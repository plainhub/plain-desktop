use super::MonitorEntry;
use super::monitor_id;
use windows::Win32::Foundation::RECT;
use windows::Win32::Graphics::Gdi::HMONITOR;

#[test]
fn monitor_ids_are_stable_indexed_descriptors() {
    let entry = MonitorEntry {
        hmonitor: HMONITOR(std::ptr::null_mut()),
        name: "\\\\.\\DISPLAY1".to_string(),
        frame: RECT {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        },
        dpi: 96,
    };
    assert_eq!(monitor_id(0, &entry), "0:\\\\.\\DISPLAY1:0:0:1920:1080");
}

#[test]
fn capture_uses_thread_safe_d3d_interfaces() {
    fn shared<T: Send + Sync>() {}
    shared::<super::WindowsCapture>();
}
