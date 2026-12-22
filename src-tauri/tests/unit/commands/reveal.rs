use super::*;

struct Directory(PathBuf);
impl Directory {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "plain-file-actions-{}",
            plain_rs::features::record_id::generate()
        ));
        std::fs::create_dir_all(&root).unwrap();
        Self(root)
    }
}
impl Drop for Directory {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn platform_actions_accept_existing_absolute_files_only() {
    let root = Directory::new();
    let file = root.0.join("document.txt");
    std::fs::write(&file, b"document").unwrap();
    assert_eq!(
        existing_file(file.to_str().unwrap()).unwrap(),
        std::fs::canonicalize(&file).unwrap()
    );
    assert!(existing_file(root.0.to_str().unwrap()).is_err());
    assert!(existing_file(root.0.join("missing").to_str().unwrap()).is_err());
    for reference in [
        "fid:abcdef.txt",
        "app://document.txt",
        "document.txt",
        "file:///document.txt",
    ] {
        assert!(existing_file(reference).is_err(), "{reference}");
    }
}

#[test]
fn display_name_uses_the_selected_files_basename() {
    assert_eq!(display_name(Path::new("document.txt")), "document.txt");
    assert_eq!(display_name(Path::new("")), "file");
}

#[test]
fn download_dir_write_creates_new_file_and_blocks_traversal_and_overwrites() {
    let root = Directory::new();
    let saved = write_new_file_in_dir(&root.0, "capture.jpg", b"jpeg-bytes").unwrap();
    assert_eq!(saved.parent(), Some(std::fs::canonicalize(&root.0).unwrap().as_path()));
    assert_eq!(std::fs::read(&saved).unwrap(), b"jpeg-bytes");
    let next = write_new_file_in_dir(&root.0, "capture.jpg", b"other").unwrap();
    assert_eq!(next, saved.with_file_name("capture (1).jpg"));
    assert_eq!(std::fs::read(next).unwrap(), b"other");
    assert_eq!(std::fs::read(saved).unwrap(), b"jpeg-bytes");
    // Must reject traversal, path separators, NUL, and special names
    for unsafe_name in [
        "",
        ".",
        "..",
        "../escape.jpg",
        "sub/capture.jpg",
        "sub\\capture.jpg",
        "/etc/passwd",
        "bad\0name.jpg",
    ] {
        assert!(
            write_new_file_in_dir(&root.0, unsafe_name, b"x").is_err(),
            "expected rejection for {unsafe_name:?}"
        );
    }
}

#[test]
fn repeated_note_exports_preserve_previous_downloads() {
    let root = Directory::new();
    let dir = std::fs::canonicalize(&root.0).unwrap();
    let names = ["notes.zip", "notes (1).zip", "notes (2).zip"];
    for name in names {
        let path = write_new_file_in_dir(&root.0, "notes.zip", name.as_bytes()).unwrap();
        assert_eq!(path, dir.join(name));
    }
    for name in names {
        assert_eq!(std::fs::read(dir.join(name)).unwrap(), name.as_bytes());
    }
}

#[test]
fn percent_decode_handles_unicode_and_rejects_malformed_sequences() {
    assert_eq!(percent_decode_utf8("%E5%9B%BE%20%231.jpg").unwrap(), "图 #1.jpg");
    assert!(percent_decode_utf8("bad%2").is_err());
    assert!(percent_decode_utf8("bad%ZZ").is_err());
}
