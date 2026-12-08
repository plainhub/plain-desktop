use super::validate_backup_destination;

#[test]
fn backup_must_be_saved_outside_managed_storage() {
    let root = plain_libs::temporary::tempdir().unwrap();
    let data = root.path().join("data");
    let cache = root.path().join("cache");
    std::fs::create_dir(&data).unwrap();
    std::fs::create_dir(&cache).unwrap();
    assert!(validate_backup_destination(&data.join("backup.zip"), &data, &cache).is_err());
    assert!(validate_backup_destination(&cache.join("backup.zip"), &data, &cache).is_err());
    assert!(validate_backup_destination(&root.path().join("backup.zip"), &data, &cache).is_ok());
    #[cfg(unix)]
    {
        let original = data.join("plain.db");
        let outside = root.path().join("linked.zip");
        std::fs::write(&original, b"synthetic").unwrap();
        std::os::unix::fs::symlink(original, &outside).unwrap();
        assert!(validate_backup_destination(&outside, &data, &cache).is_err());
    }
}

#[tokio::test]
async fn desktop_restore_applies_only_on_next_process_launch() {
    use plain_libs::filesystem::export::copy_file;
    use std::{fs, path::PathBuf, process::Command};

    const ROOT: &str = "PLAINAPP_TEST_RESTORE_ROOT";
    const PHASE: &str = "PLAINAPP_TEST_RESTORE_PHASE";
    if let Some(phase) = std::env::var_os(PHASE) {
        let root = PathBuf::from(std::env::var_os(ROOT).unwrap());
        let data = root.join("data");
        let cache = root.join("cache");
        let core = crate::bootstrap::open_desktop_core(&data, &cache).unwrap();
        let managed = data.join("test-note.txt");
        let temporary = cache.join("test-cache-file");
        let outside = root.join("original.txt");
        if phase == "stage" {
            fs::write(&managed, b"backed up").unwrap();
            fs::write(&outside, b"outside data directory").unwrap();
            let management = core.native_management().unwrap();
            let archive = management.export_app_backup().await.unwrap();
            let destination = root.join("backup.zip");
            validate_backup_destination(&destination, &data, &cache).unwrap();
            copy_file(archive.as_ref(), &destination).unwrap();
            fs::write(&managed, b"changed after backup").unwrap();
            fs::write(&temporary, b"old cache").unwrap();
            management
                .stage_app_restore(destination.to_str().unwrap().into())
                .await
                .unwrap();
            assert_eq!(fs::read(&managed).unwrap(), b"changed after backup");
            let rejected = crate::bootstrap::open_desktop_core(&data, &cache).err();
            assert_eq!(
                rejected.as_deref(),
                Some("Restore requires a process restart")
            );
        } else {
            assert_eq!(fs::read(&managed).unwrap(), b"backed up");
            assert_eq!(fs::read(&outside).unwrap(), b"outside data directory");
            assert!(!temporary.exists());
        }
        core.stop_core().await;
        return;
    }

    let root = plain_libs::temporary::tempdir().unwrap();
    let test = format!(
        "{}::desktop_restore_applies_only_on_next_process_launch",
        module_path!().split_once("::").unwrap().1,
    );
    for phase in ["stage", "restore"] {
        let result = Command::new(std::env::current_exe().unwrap())
            .args(["--exact", &test])
            .env(ROOT, root.path().canonicalize().unwrap())
            .env(PHASE, phase)
            .output()
            .unwrap();
        assert!(
            result.status.success() && String::from_utf8_lossy(&result.stdout).contains("1 passed"),
            "{phase}: {}\n{}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr),
        );
    }
}
