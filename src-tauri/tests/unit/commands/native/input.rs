use super::start_worker;

#[test]
fn open_reports_device_failure_before_any_session_starts() {
    let error = start_worker(|_| Err("Access denied".into())).unwrap_err();
    assert_eq!(error, "Access denied");
    assert_eq!(
        start_worker(|_| Ok(())).unwrap_err(),
        "Input worker disconnected"
    );
}

#[test]
fn open_waits_for_the_device_and_preserves_runtime_failure() {
    let worker = start_worker(|ready| {
        ready.send(()).unwrap();
        Err("Device removed".into())
    })
    .unwrap();
    assert_eq!(worker.join().unwrap().unwrap_err(), "Device removed");
}
