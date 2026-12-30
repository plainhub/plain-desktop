fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        use std::{path::PathBuf, process::Command};
        let dev_signing = u8::from(std::env::var("PROFILE").as_deref() == Ok("debug"));
        println!("cargo:rustc-env=PLAINAPP_DEV_SIGNING={dev_signing}");
        let out = PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let architecture = match std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() {
            Ok("aarch64") => "arm64",
            Ok("x86_64") => "x86_64",
            _ => panic!("Unsupported macOS target architecture"),
        };
        println!("cargo:rerun-if-changed=macos-speaker/Info.plist");
        let build = Command::new("plutil")
            .args([
                "-extract",
                "CFBundleVersion",
                "raw",
                "macos-speaker/Info.plist",
            ])
            .output()
            .expect("Read audio driver version");
        assert!(build.status.success());
        let version: u32 = std::str::from_utf8(&build.stdout)
            .unwrap()
            .trim()
            .parse()
            .unwrap();
        println!("cargo:rustc-env=PLAINAPP_HAL_BUILD={version}");
        for name in [
            "macos_ble",
            "macos_speaker",
            "macos_input",
            "macos_mirror",
            "macos_notification",
            "macos_usb",
        ] {
            let source = format!("src/host/{name}.m");
            let object = out.join(format!("{name}.o"));
            let archive = out.join(format!("libplain_{name}.a"));
            assert!(
                Command::new("xcrun")
                    .args([
                        "clang",
                        "-arch",
                        architecture,
                        "-fobjc-arc",
                        "-c",
                        &source,
                        "-o"
                    ])
                    .arg(&object)
                    .status()
                    .expect("Run macOS Objective-C compiler")
                    .success()
            );
            assert!(
                Command::new("xcrun")
                    .args(["ar", "rcs"])
                    .arg(archive)
                    .arg(object)
                    .status()
                    .expect("Archive macOS host code")
                    .success()
            );
            println!("cargo:rerun-if-changed={source}");
            println!("cargo:rustc-link-lib=static=plain_{name}");
        }
        println!("cargo:rustc-link-search=native={}", out.display());
        // Rust's linker invocation omits the Clang runtime used by Objective-C @available.
        let runtime = Command::new("xcrun")
            .args(["clang", "--print-file-name=libclang_rt.osx.a"])
            .output()
            .expect("Locate the active Xcode Clang runtime");
        assert!(
            runtime.status.success(),
            "Locate the active Xcode Clang runtime"
        );
        let runtime = String::from_utf8(runtime.stdout).expect("Read the Clang runtime path");
        let runtime = std::path::Path::new(runtime.trim());
        assert!(
            runtime.is_absolute() && runtime.is_file(),
            "Missing Clang runtime: {}",
            runtime.display()
        );
        println!(
            "cargo:rustc-link-search=native={}",
            runtime.parent().unwrap().display()
        );
        println!("cargo:rustc-link-lib=static:-bundle=clang_rt.osx");
        println!("cargo:rerun-if-env-changed=DEVELOPER_DIR");
        println!("cargo:rerun-if-changed=macos-camera/camera.h");
        println!("cargo:rerun-if-changed=src/host/macos_camera.h");
        println!("cargo:rerun-if-changed=macos-speaker/device.h");
        println!("cargo:rerun-if-changed=macos-speaker/pcm.h");
        println!("cargo:rerun-if-changed=src/host/macos_video.h");
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,UserNotifications");
        // IOUSBHost arrived in macOS 10.15; keep the app's existing deployment target.
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,IOUSBHost");
        for framework in [
            "AVFoundation",
            "QuartzCore",
            "Accelerate",
            "VideoToolbox",
            "CoreBluetooth",
            "IOKit",
            "CoreAudio",
            "CoreMedia",
            "CoreMediaIO",
            "SystemExtensions",
            "CoreVideo",
            "CoreGraphics",
            "ScreenCaptureKit",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    build_tauri();
}

fn build_tauri() {
    let attributes =
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "check_desktop_update",
            "install_desktop_update",
            "usb_list_devices",
            "usb_claim_prompt",
            "usb_connect",
            "usb_disconnect",
        ]));
    let attributes = attributes
        .plugin(
            "opener",
            tauri_build::InlinedPlugin::new()
                .commands(&["open_url", "open_path", "reveal_item_in_dir"])
                .default_permission(tauri_build::DefaultPermissionRule::Allow(vec![
                    "allow-open-url".into(),
                    "allow-reveal-item-in-dir".into(),
                ])),
        )
        .plugin(
            "notification",
            tauri_build::InlinedPlugin::new()
                .commands(&["is_permission_granted", "request_permission", "notify"])
                .default_permission(tauri_build::DefaultPermissionRule::AllowAllCommands),
        );
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() != Ok("windows")
        || std::env::var("CARGO_CFG_TARGET_ENV").as_deref() != Ok("msvc")
    {
        tauri_build::try_build(attributes).expect("Run Tauri build");
        return;
    }

    // Link the manifest into both the app and the unit-test executable.
    // TaskDialogIndirect is only exported by Common Controls v6.
    let manifest =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTUAC:NO");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());

    let windows = tauri_build::WindowsAttributes::new_without_app_manifest();
    tauri_build::try_build(attributes.windows_attributes(windows)).expect("Run Tauri build");
}
