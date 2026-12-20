use plain_libs::media::camera::{HEIGHT, WIDTH};
use super::speaker::CaptureContext;
use pipewire::{self as pw, properties::properties, spa, stream::StreamState};
use plain_rs::features::services::hardware_sharing::HardwareType;
use std::{
    collections::VecDeque,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

pub(super) const ROUTING: &str = "sink";

pub(super) fn capabilities() -> (bool, bool, bool) {
    let connected = available();
    (connected, connected, connected)
}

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

const CAMERA_BYTES: usize = WIDTH * HEIGHT * 3;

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
    pub(super) fn open(kind: HardwareType) -> Result<Self, String> {
        let frames = Arc::new(match kind {
            // PipeWire can request a buffer before the first phone frame arrives.
            HardwareType::Camera => Frames::Camera(Mutex::new(vec![0; CAMERA_BYTES])),
            HardwareType::Microphone => Frames::Microphone(Mutex::default()),
            HardwareType::Speaker => return Err("Expected a phone input".into()),
        });
        let source = frames.clone();
        let worker = super::input::start_worker(move |ready| {
            run(source, Some(ready)).map_err(|e| e.to_string())
        })?;
        Ok(Self { frames, worker })
    }

    pub(super) fn write(&self, frame: Vec<u8>) -> Result<(), String> {
        if self.worker.is_finished() {
            return Err("PipeWire input disconnected".into());
        }
        match &*self.frames {
            Frames::Camera(latest) => {
                *latest.lock().unwrap() = frame;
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
                    width: WIDTH as u32,
                    height: HEIGHT as u32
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
                    context.deliver(&pcm[..pcm.len() / 4 * 4], 1.0);
                }
                return;
            }
            Self::Camera(latest) => {
                let image = latest.lock().unwrap();
                if let Some(out) = bytes.get_mut(..image.len()) {
                    out.copy_from_slice(&image);
                    (WIDTH as i32 * 3, image.len())
                } else {
                    (WIDTH as i32 * 3, 0)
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
    let node = match &*frames {
        Frames::Speaker(_) => super::speaker::SINK_NAME,
        Frames::Microphone(_) => super::speaker::SOURCE_NAME,
        Frames::Camera(_) => name,
    };
    let stream = pw::stream::StreamBox::new(
        &core,
        name,
        properties! {
            "media.class" => class, "media.type" => media, "node.name" => node,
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
    let mut params = vec![param];
    let buffers;
    if matches!(*frames, Frames::Camera(_)) {
        use spa::pod::{Object, Property, Value};
        let layout = Object {
            type_: spa::sys::SPA_TYPE_OBJECT_ParamBuffers,
            id: spa::sys::SPA_PARAM_Buffers,
            properties: vec![
                Property::new(spa::sys::SPA_PARAM_BUFFERS_blocks, Value::Int(1)),
                Property::new(
                    spa::sys::SPA_PARAM_BUFFERS_size,
                    Value::Int(CAMERA_BYTES as i32),
                ),
                Property::new(
                    spa::sys::SPA_PARAM_BUFFERS_stride,
                    Value::Int((WIDTH * 3) as i32),
                ),
            ],
        };
        buffers = spa::pod::serialize::PodSerializer::serialize(
            std::io::Cursor::new(Vec::new()),
            &Value::Object(layout),
        )
        .map_err(|_| "PipeWire buffer encoding failed")?
        .0
        .into_inner();
        params.push(spa::pod::Pod::from_bytes(&buffers).ok_or("Invalid video buffers")?);
    }
    stream.connect(
        if sink {
            spa::utils::Direction::Input
        } else {
            spa::utils::Direction::Output
        },
        None,
        pw::stream::StreamFlags::MAP_BUFFERS,
        &mut params,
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
