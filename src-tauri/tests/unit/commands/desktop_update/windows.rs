use super::*;

#[test]
fn system_installer_uses_an_absolute_path_and_rejects_embedded_nuls() {
    let installer = msiexec().unwrap();
    assert!(installer.is_absolute());
    assert!(installer.ends_with("msiexec.exe"));
    let text = OsStr::new(r"C:\Program Files\测试.msi");
    let encoded = wide(text).unwrap();
    assert_eq!(encoded.last(), Some(&0));
    assert_eq!(OsString::from_wide(&encoded[..encoded.len() - 1]), text);
    assert!(wide(OsStr::new("setup\0.exe")).is_err());
}
