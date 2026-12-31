use super::MacosCapture;
use super::monitor_id;
use super::native_display_geometry;
use super::pack_bgra_rows;
use super::parse_display_id;
use super::select_display_by_native_id;
use crate::capture::{Capture, CaptureErrorCode};
use objc2_core_graphics::{CGDisplayCopyDisplayMode, CGDisplayMode};

#[test]
fn capture_uses_active_display_mode_pixels() {
    let displays = MacosCapture::new().displays().expect("active displays");
    for display in displays {
        let id = parse_display_id(&display.id).expect("display id");
        let mode = CGDisplayCopyDisplayMode(id).expect("active display mode");
        assert_eq!(
            (
                display.physical_size.width as usize,
                display.physical_size.height as usize
            ),
            (
                CGDisplayMode::pixel_width(Some(&mode)),
                CGDisplayMode::pixel_height(Some(&mode))
            ),
        );
    }
}

#[test]
fn mixed_dpi_selection_uses_native_id_instead_of_rescaling_global_coordinates() {
    let monitors = vec![
        native_display_geometry(11, 0.0, 0.0, 1512.0, 982.0, 2.0).expect("Retina geometry"),
        native_display_geometry(22, 1512.0, 0.0, 1920.0, 1080.0, 1.0).expect("external geometry"),
    ];

    assert_eq!(select_display_by_native_id(&monitors, 22).unwrap(), 1);
    assert_eq!(monitors[0].physical_size.width, 3024);
    assert_eq!(monitors[1].physical_size.width, 1920);
}

#[test]
fn native_id_mapping_fails_closed_for_missing_or_duplicate_monitors() {
    let monitor = native_display_geometry(42, 0.0, 0.0, 100.0, 100.0, 2.0).expect("valid geometry");

    assert_eq!(
        select_display_by_native_id(std::slice::from_ref(&monitor), 7)
            .expect_err("missing display")
            .code,
        CaptureErrorCode::NoMonitor
    );
    assert_eq!(
        select_display_by_native_id(&[monitor.clone(), monitor], 42)
            .expect_err("ambiguous display")
            .code,
        CaptureErrorCode::InvalidMonitor
    );
}

#[test]
fn display_geometry_rejects_invalid_core_graphics_bounds() {
    for invalid in [
        native_display_geometry(1, f64::NAN, 0.0, 100.0, 100.0, 1.0),
        native_display_geometry(1, 0.0, 0.0, 0.0, 100.0, 1.0),
        native_display_geometry(1, 0.0, 0.0, 100.0, 100.0, 0.0),
    ] {
        assert_eq!(
            invalid.expect_err("invalid display bounds").code,
            CaptureErrorCode::InvalidMonitor
        );
    }
}

#[test]
fn display_id_round_trip_rejects_zero_and_garbage() {
    let id = monitor_id(7);
    assert_eq!(parse_display_id(&id), Some(7));
    assert_eq!(parse_display_id("macos-cg-display:0"), None);
    assert_eq!(parse_display_id("macos-cg-display:xyz"), None);
    assert_eq!(parse_display_id("wayland-winit:0"), None);
}

#[test]
fn rgba_conversion_removes_padding_and_swaps_channels_in_place() {
    let tight = vec![1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255];
    let padded = vec![
        1, 2, 3, 255, 4, 5, 6, 255, 100, 101, 102, 103, 7, 8, 9, 255, 10, 11, 12, 255, 104, 105,
        106, 107,
    ];
    let expected = vec![3, 2, 1, 255, 6, 5, 4, 255, 9, 8, 7, 255, 12, 11, 10, 255];
    for (source, stride) in [(tight, 8), (padded, 12)] {
        let ptr = source.as_ptr();
        let result = pack_bgra_rows(source, stride, 8, 2).expect("valid native layout");
        assert_eq!(result, expected);
        assert_eq!(result.as_ptr(), ptr, "reuse the original allocation");
    }
}

#[test]
fn rgba_conversion_rejects_invalid_native_layouts() {
    for (source, source_stride) in [(vec![0; 24], 4), (vec![0; 23], 12)] {
        assert_eq!(
            pack_bgra_rows(source, source_stride, 8, 2)
                .unwrap_err()
                .code,
            CaptureErrorCode::InvalidFrame
        );
    }
    assert_eq!(
        pack_bgra_rows(Vec::new(), usize::MAX, 8, 2)
            .unwrap_err()
            .code,
        CaptureErrorCode::FrameTooLarge
    );
}
