// Hold the original device for exactly one connected stream. A failed switch
// leaves manual routing available and must never trigger a restore.
struct Route<T: PartialEq, R: Fn() -> Option<T>, W: Fn(&T) -> bool> {
    previous: T,
    target: T,
    current: R,
    select: W,
}

impl<T: PartialEq, R: Fn() -> Option<T>, W: Fn(&T) -> bool> Drop for Route<T, R, W> {
    fn drop(&mut self) {
        if (self.current)().as_ref() == Some(&self.target) {
            (self.select)(&self.previous);
        }
    }
}

fn switch<T: PartialEq>(
    target: T,
    current: impl Fn() -> Option<T>,
    select: impl Fn(&T) -> bool,
) -> Option<impl Drop> {
    let previous = current()?;
    if previous == target || !select(&target) {
        return None;
    }
    Some(Route {
        previous,
        target,
        current,
        select,
    })
}

#[cfg(target_os = "macos")]
pub(super) fn connect() -> Option<impl Drop> {
    use objc2::rc::Retained;
    use objc2_foundation::NSString;

    unsafe extern "C" {
        fn plain_speaker_copy_uid(target: bool) -> *mut NSString;
        fn plain_speaker_set_output(uid: *const NSString) -> bool;
    }
    // Store stable UIDs so a restarted audio service cannot redirect a restore
    // to an unrelated device that inherited the old numeric ID.
    let uid = |target| unsafe {
        Retained::from_raw(plain_speaker_copy_uid(target)).map(|value| value.to_string())
    };
    switch(
        uid(true)?,
        move || uid(false),
        |id| unsafe { plain_speaker_set_output(Retained::as_ptr(&NSString::from_str(id))) },
    )
}

#[cfg(target_os = "linux")]
pub(in crate::commands::native) const SINK_NAME: &str = "plainapp_speaker";

#[cfg(target_os = "linux")]
pub(super) fn connect() -> Option<impl Drop> {
    select_default(SINK_NAME, "get-default-sink", "set-default-sink")
}

#[cfg(target_os = "linux")]
pub(in crate::commands::native) const SOURCE_NAME: &str = "plainapp_microphone";

#[cfg(target_os = "linux")]
pub(in crate::commands::native) fn connect_microphone() -> Option<impl Drop> {
    select_default(SOURCE_NAME, "get-default-source", "set-default-source")
}

#[cfg(target_os = "linux")]
fn select_default(
    target: &str,
    get: &'static str,
    set: &'static str,
) -> Option<impl Drop + Send + 'static> {
    use std::process::Command;
    // PipeWire's PulseAudio server exposes the node name as its device ID.
    // A native-only PipeWire session can still use the system device picker.
    switch(
        target.to_owned(),
        move || {
            let result = Command::new("pactl").arg(get).output().ok()?;
            let name = String::from_utf8(result.stdout).ok()?.trim().to_owned();
            (result.status.success() && !name.is_empty()).then_some(name)
        },
        move |id| {
            // The PulseAudio compatibility server can see a new node slightly
            // later than PipeWire. Only retry while publishing our own node.
            for attempt in 0..5 {
                let Ok(result) = Command::new("pactl").args([set, id]).output() else {
                    return false;
                };
                if result.status.success() {
                    return true;
                }
                if (id != SOURCE_NAME && id != SINK_NAME) || attempt == 4 {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(40));
            }
            false
        },
    )
}

#[cfg(test)]
#[path = "../../../../tests/unit/commands/native/speaker_routing.rs"]
mod tests;
