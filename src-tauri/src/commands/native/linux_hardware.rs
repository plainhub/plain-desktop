use super::speaker::CaptureContext;
use pipewire::{self as pw, properties::properties, spa, stream::StreamState};
use plain_rs::features::services::hardware_sharing::HardwareKind;
use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

static ROUTED: AtomicBool = AtomicBool::new(false);

pub(super) fn selected() -> bool {
    ROUTED.load(Ordering::Relaxed)
}

pub(super) fn available() -> bool {
    pw::init();
    let Ok(main) = pw::main_loop::MainLoopBox::new(None) else {
        return false;
    };
    let Ok(context) = pw::context::ContextBox::new(main.loop_(), None) else {
        return false;
    };
    context.connect(None).is_ok()
}

enum Frames {
    Speaker(Arc<CaptureContext>),
    Microphone(Mutex<VecDeque<u8>>),
    Camera(Mutex<Vec<u8>>),
}

pub(super) struct Device {
    frames: Arc<Frames>,
    worker: std::thread::JoinHandle<Result<(), String>>,
}

impl Device {
    pub(super) fn open(kind: HardwareKind) -> Result<Self, String> {
        let frames = Arc::new(match kind {
            HardwareKind::Camera => Frames::Camera(Mutex::default()),
            HardwareKind::Microphone => Frames::Microphone(Mutex::default()),
            HardwareKind::Speaker => return Err("Expected a phone input".into()),
        });
        let source = frames.clone();
        let (ready, result) = mpsc::sync_channel(1);
        let worker = std::thread::Builder::new()
            .name("phone-input".into())
            .spawn(move || run(source, Some(ready)).map_err(|e| e.to_string()))
            .map_err(|e| e.to_string())?;
        if result.recv().is_err() {
            worker.join().map_err(|_| "PipeWire worker failed")??;
            return Err("PipeWire disconnected".into());
        }
        Ok(Self { frames, worker })
    }

    pub(super) fn write(&self, frame: &[u8]) -> Result<(), String> {
        if self.worker.is_finished() {
            return Err("PipeWire input disconnected".into());
        }
        match &*self.frames {
            Frames::Camera(latest) => {
                let rgb = plain_libs::image::camera_rgb(frame)?;
                *latest.lock().unwrap() = rgb;
            }
            Frames::Microphone(queue) => {
                let mut pcm = queue.lock().unwrap();
                pcm.extend(frame);
                let expired = pcm.len().saturating_sub(9600);
                pcm.drain(..expired);
            }
            Frames::Speaker(_) => unreachable!(),
        }
        Ok(())
    }
}

pub(super) fn capture(context: &Arc<CaptureContext>) -> Result<(), String> {
    let result = run(Arc::new(Frames::Speaker(context.clone())), None);
    ROUTED.store(false, Ordering::Relaxed);
    result.map_err(|e| e.to_string())
}

fn format(video: bool, sink: bool) -> Result<Vec<u8>, Box<dyn std::error::Error>> {
    use spa::param::format::{FormatProperties as Key, MediaSubtype, MediaType};
    let object = if video {
        spa::pod::object!(
            spa::utils::SpaTypes::ObjectParamFormat,
            spa::param::ParamType::EnumFormat,
            spa::pod::property!(Key::MediaType, Id, MediaType::Video),
            spa::pod::property!(Key::MediaSubtype, Id, MediaSubtype::Raw),
            spa::pod::property!(Key::VideoFormat, Id, spa::param::video::VideoFormat::RGB),
            spa::pod::property!(
                Key::VideoSize,
                Rectangle,
                spa::utils::Rectangle {
                    width: 640,
                    height: 480
                }
            ),
            spa::pod::property!(
                Key::VideoFramerate,
                Fraction,
                spa::utils::Fraction { num: 30, denom: 1 }
            ),
        )
    } else {
        let mut info = spa::param::audio::AudioInfoRaw::new();
        info.set_format(spa::param::audio::AudioFormat::S16LE);
        info.set_rate(48000);
        info.set_channels(if sink { 2 } else { 1 });
        let mut positions = [0; spa::param::audio::MAX_CHANNELS];
        if sink {
            positions[0] = spa::sys::SPA_AUDIO_CHANNEL_FL;
            positions[1] = spa::sys::SPA_AUDIO_CHANNEL_FR;
        } else {
            positions[0] = spa::sys::SPA_AUDIO_CHANNEL_MONO;
        }
        info.set_position(positions);
        spa::pod::Object {
            type_: spa::sys::SPA_TYPE_OBJECT_Format,
            id: spa::sys::SPA_PARAM_EnumFormat,
            properties: info.into(),
        }
    };
    Ok(spa::pod::serialize::PodSerializer::serialize(
        std::io::Cursor::new(Vec::new()),
        &spa::pod::Value::Object(object),
    )
    .map_err(|_| "PipeWire format encoding failed")?
    .0
    .into_inner())
}

impl Frames {
    fn process(&self, data: &mut spa::buffer::Data) {
        let offset = data.chunk().offset() as usize;
        let length = data.chunk().size() as usize;
        let Some(bytes) = data.data() else { return };
        let (stride, size) = match self {
            Self::Speaker(context) => {
                if let Some(pcm) = bytes.get(offset..offset.saturating_add(length)) {
                    context.deliver(&pcm[..pcm.len() / 4 * 4]);
                }
                return;
            }
            Self::Camera(latest) => {
                let image = latest.lock().unwrap();
                if let Some(out) = bytes.get_mut(..image.len()) {
                    out.copy_from_slice(&image);
                    (640 * 3, image.len())
                } else {
                    (640 * 3, 0)
                }
            }
            Self::Microphone(queue) => {
                let mut pcm = queue.lock().unwrap();
                let size = bytes.len().min(1920) & !1;
                let count = size.min(pcm.len());
                for (dst, src) in bytes.iter_mut().zip(pcm.drain(..count)) {
                    *dst = src;
                }
                bytes[count..size].fill(0);
                (2, size)
            }
        };
        let chunk = data.chunk_mut();
        *chunk.offset_mut() = 0;
        *chunk.stride_mut() = stride;
        *chunk.size_mut() = size as u32;
    }
}

fn run(
    frames: Arc<Frames>,
    mut ready: Option<mpsc::SyncSender<()>>,
) -> Result<(), Box<dyn std::error::Error>> {
    pw::init();
    let main = pw::main_loop::MainLoopBox::new(None)?;
    let context = pw::context::ContextBox::new(main.loop_(), None)?;
    let core = context.connect(None)?;
    let (name, class, media) = match &*frames {
        Frames::Speaker(_) => ("PlainApp Speaker", "Audio/Sink", "Audio"),
        Frames::Microphone(_) => ("PlainApp Microphone", "Audio/Source", "Audio"),
        Frames::Camera(_) => ("PlainApp Camera", "Video/Source", "Video"),
    };
    let sink = matches!(*frames, Frames::Speaker(_));
    let stream = pw::stream::StreamBox::new(
        &core,
        name,
        properties! {
            "media.class" => class, "media.type" => media, "node.name" => name,
            "node.description" => name, "node.virtual" => "true",
        },
    )?;
    let _listener = stream
        .add_local_listener_with_user_data(Arc::downgrade(&frames))
        .process(|stream, source| {
            if let (Some(source), Some(mut buffer)) = (source.upgrade(), stream.dequeue_buffer()) {
                if let Some(data) = buffer.datas_mut().first_mut() {
                    source.process(data);
                }
            }
        })
        .register()?;
    let bytes = format(matches!(*frames, Frames::Camera(_)), sink)?;
    let param = spa::pod::Pod::from_bytes(&bytes).ok_or("Invalid PipeWire format")?;
    stream.connect(
        if sink {
            spa::utils::Direction::Input
        } else {
            spa::utils::Direction::Output
        },
        None,
        pw::stream::StreamFlags::MAP_BUFFERS,
        &mut [param],
    )?;
    let start = Instant::now();
    loop {
        main.loop_()
            .iterate(pw::loop_::Timeout::Finite(Duration::from_millis(20)));
        match &*frames {
            Frames::Speaker(ctx) if ctx.stopped() => return Ok(()),
            Frames::Speaker(_) => (),
            _ if Arc::strong_count(&frames) == 1 => return Ok(()),
            _ => (),
        }
        match stream.state() {
            StreamState::Error(error) => return Err(error.into()),
            StreamState::Unconnected => return Err("PipeWire disconnected".into()),
            StreamState::Connecting if start.elapsed() > Duration::from_secs(5) => {
                return Err("PipeWire setup timed out".into());
            }
            StreamState::Connecting => (),
            state => {
                if let Frames::Speaker(ctx) = &*frames {
                    ROUTED.store(matches!(state, StreamState::Streaming), Ordering::Relaxed);
                    ctx.ready();
                }
                if let Some(sender) = ready.take() {
                    sender.send(())?;
                }
            }
        }
    }
}
