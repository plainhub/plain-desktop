use super::*;
use plain_libs::serde_json::json;

#[test]
fn file_requests_open_settings_before_acknowledgement() {
    for feature in ["IMAGES", "VIDEOS", "AUDIO", "DOCS", "FILES"] {
        let params = json!({ "feature": feature });
        let mut opened = false;
        let result = request_access(&params, || {
            opened = true;
            Ok(())
        });
        assert!(opened);
        assert_eq!(result, Ok(Value::Bool(true)));
    }
    assert_eq!(
        request_access(
            &json!({"feature": "IMAGES"}),
            || Err("window failed".into())
        ),
        Err("window failed".into())
    );
}

#[test]
fn unrelated_requests_never_open_file_settings() {
    for params in [
        json!({}),
        json!({"feature": "CLIPBOARD"}),
        json!({"feature": "UNKNOWN"}),
    ] {
        assert_eq!(request_access(&params, || panic!()), Ok(Value::Bool(false)));
    }
}
