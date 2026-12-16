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
    unsafe extern "C" {
        fn plain_speaker_output() -> u32;
        fn plain_speaker_default_output() -> u32;
        fn plain_speaker_set_output(device: u32) -> bool;
    }
    let target = unsafe { plain_speaker_output() };
    if target == 0 {
        return None;
    }
    switch(
        target,
        || {
            let id = unsafe { plain_speaker_default_output() };
            (id != 0).then_some(id)
        },
        |id| unsafe { plain_speaker_set_output(*id) },
    )
}

#[cfg(target_os = "linux")]
pub(in crate::commands::native) const SINK_NAME: &str = "plainapp_speaker";

#[cfg(target_os = "linux")]
pub(super) fn connect() -> Option<impl Drop> {
    use std::process::Command;
    // PipeWire's PulseAudio server exposes the node name as its sink ID.
    // A native-only PipeWire session can still use the system device picker.
    switch(
        SINK_NAME.to_owned(),
        || {
            let result = Command::new("pactl")
                .arg("get-default-sink")
                .output()
                .ok()?;
            let name = String::from_utf8(result.stdout).ok()?.trim().to_owned();
            (result.status.success() && !name.is_empty()).then_some(name)
        },
        |id| {
            Command::new("pactl")
                .args(["set-default-sink", id])
                .output()
                .is_ok_and(|result| result.status.success())
        },
    )
}

#[cfg(test)]
#[path = "../../../../tests/unit/commands/native/speaker_routing.rs"]
mod tests;
