#[test]
fn cold_start_receive_radio_does_not_scan_or_request_permission() {
    use std::{path::Path, process::Command};

    let root = Path::new(env!("CARGO_MANIFEST_DIR"));
    let target = root.join("../target/macos-ble-check");
    std::fs::create_dir_all(&target).unwrap();
    let executable = target.join(format!("lifecycle-{}", std::process::id()));
    let status = Command::new("xcrun")
        .args([
            "clang",
            "-fobjc-arc",
            "-mmacosx-version-min=10.15",
            "-framework",
            "CoreBluetooth",
            "-framework",
            "Foundation",
        ])
        .arg(root.join("tests/unit/host/ble/macos_lifecycle.m"))
        .arg("-o")
        .arg(&executable)
        .status()
        .unwrap();
    assert!(status.success(), "Compile macOS Bluetooth lifecycle test");
    let result = Command::new(&executable).status().unwrap();
    std::fs::remove_file(&executable).unwrap();
    assert!(result.success(), "macOS Bluetooth lifecycle regression");
}
