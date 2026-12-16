//! The 14-byte header is shared with Android's VideoPacket and the web player.
use std::time::{Duration, Instant};

pub(super) const HEADER: usize = 14;
pub(super) const MAX_CONFIG: usize = 64 * 1024;
const RETRY: Duration = Duration::from_millis(400);

pub(super) struct Frame {
    pub bytes: Vec<u8>,
    pub key: bool,
    #[cfg(any(test, target_os = "windows"))]
    pub pts: i64,
}

impl Frame {
    pub fn turns(&self) -> u8 {
        (self.bytes[2] >> 3) & 3
    }

    pub fn data(&self) -> &[u8] {
        &self.bytes[1 + HEADER..]
    }
}

pub(super) enum Action {
    Decode(Frame),
    Skip,
    RequestKey,
    Unsupported,
}

#[derive(Default)]
pub(super) struct Stream {
    next: Option<u32>,
    requested: Option<Instant>,
}

impl Stream {
    pub fn recover(&mut self, now: Instant) -> Action {
        self.next = None;
        if self
            .requested
            .is_some_and(|t| now.duration_since(t) < RETRY)
        {
            return Action::Skip;
        }
        self.requested = Some(now);
        Action::RequestKey
    }

    pub fn accept(&mut self, bytes: Vec<u8>, now: Instant) -> Action {
        // Byte 0 is the native socket event tag. The media packet follows it.
        if bytes.len() <= 1 + HEADER || bytes[..2] != [1, 0x56] || bytes[2] & !(1 | (3 << 3)) != 0 {
            return Action::Unsupported;
        }
        let key = bytes[2] & 1 != 0;
        let id = u32::from_be_bytes(bytes[3..7].try_into().unwrap());
        #[cfg(any(test, target_os = "windows"))]
        let pts = i64::from_be_bytes(bytes[7..15].try_into().unwrap());
        if !key && self.next != Some(id) {
            return self.recover(now);
        }
        self.next = Some(id.wrapping_add(1));
        self.requested = None;
        Action::Decode(Frame {
            bytes,
            key,
            #[cfg(any(test, target_os = "windows"))]
            pts,
        })
    }
}

pub(super) fn nals(mut data: &[u8]) -> impl Iterator<Item = &[u8]> {
    std::iter::from_fn(move || {
        let body = data
            .strip_prefix(&[0, 0, 0, 1])
            .or_else(|| data.strip_prefix(&[0, 0, 1]))?;
        let end = body
            .windows(3)
            .position(|w| w == [0, 0, 1])
            .map_or(body.len(), |n| {
                if n > 0 && body[n - 1] == 0 { n - 1 } else { n }
            });
        let (nal, next) = body.split_at(end);
        data = next;
        (!nal.is_empty()).then_some(nal)
    })
}

pub(super) fn parameters(config: &[u8]) -> Option<(&[u8], &[u8])> {
    if config.len() > MAX_CONFIG {
        return None;
    }
    let (mut sps, mut pps) = (None, None);
    for part in nals(config) {
        match part[0] & 0x9f {
            7 if part.len() >= 4 => sps = Some(part),
            8 if part.len() >= 2 => pps = Some(part),
            _ => {}
        }
    }
    Some((sps?, pps?))
}

#[cfg(test)]
#[path = "../../../../tests/unit/commands/native/mirror/stream.rs"]
mod tests;
