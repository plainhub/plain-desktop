use std::{
    ffi::c_void,
    future::Future,
    io::{self, BufRead, Cursor},
    pin::Pin,
    ptr::NonNull,
    task::{Context, Poll, ready},
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::oneshot,
};

const BULK: usize = 16 * 1024;
type Transfer = oneshot::Receiver<io::Result<Vec<u8>>>;

unsafe extern "C" {
    fn plain_usb_open_port(id: u64, output_packet_size: *mut u16) -> *mut c_void;
    fn plain_usb_close_port(raw: *mut c_void);
    fn plain_usb_submit(
        raw: *mut c_void,
        input: bool,
        bytes: *const u8,
        len: u32,
        context: *mut c_void,
        complete: extern "C" fn(*mut c_void, i32, *const u8, u32),
    ) -> bool;
}

pub(crate) struct Port {
    raw: NonNull<c_void>,
    output_packet_size: usize,
    incoming: Option<Transfer>,
    outgoing: Option<Transfer>,
    buffered: Cursor<Vec<u8>>,
}

// The retained IOKit port is not a UI object; only this owner submits and closes transfers.
unsafe impl Send for Port {}

impl Drop for Port {
    fn drop(&mut self) {
        unsafe { plain_usb_close_port(self.raw.as_ptr()) }
    }
}

impl Port {
    pub(super) fn open(id: u64) -> Result<Self, &'static str> {
        let mut output_packet_size = 0;
        let raw = NonNull::new(unsafe { plain_usb_open_port(id, &mut output_packet_size) })
            .ok_or("usb_interface_busy")?;
        Ok(Self {
            raw,
            output_packet_size: output_packet_size as usize,
            incoming: None,
            outgoing: None,
            buffered: Cursor::default(),
        })
    }

    fn submit(&self, input: bool, bytes: &[u8], len: usize) -> io::Result<Transfer> {
        extern "C" fn completed(context: *mut c_void, status: i32, data: *const u8, len: u32) {
            // IOKit completes each accepted submission once; the pointer is valid only here.
            let reply: Box<oneshot::Sender<io::Result<Vec<u8>>>> =
                unsafe { Box::from_raw(context.cast()) };
            let result = if status != 0 {
                Err(io::Error::new(
                    io::ErrorKind::BrokenPipe,
                    format!("USB I/O failed: {status:#x}"),
                ))
            } else if data.is_null() || len == 0 {
                Ok(Vec::new())
            } else {
                Ok(unsafe { std::slice::from_raw_parts(data, len as usize) }.to_vec())
            };
            let _ = reply.send(result);
        }

        let (send, receive) = oneshot::channel::<io::Result<Vec<u8>>>();
        let context = Box::into_raw(Box::new(send)).cast();
        if unsafe {
            plain_usb_submit(
                self.raw.as_ptr(),
                input,
                bytes.as_ptr(),
                len as u32,
                context,
                completed,
            )
        } {
            Ok(receive)
        } else {
            // Failed submissions do not run the completion.
            drop(unsafe { Box::from_raw(context.cast::<oneshot::Sender<io::Result<Vec<u8>>>>()) });
            Err(io::Error::new(
                io::ErrorKind::BrokenPipe,
                "USB I/O submission failed",
            ))
        }
    }
}

fn poll_transfer(
    pending: &mut Option<Transfer>,
    cx: &mut Context<'_>,
) -> Poll<io::Result<Vec<u8>>> {
    let Some(receiver) = pending else {
        return Poll::Ready(Ok(Vec::new()));
    };
    let result = ready!(Pin::new(receiver).poll(cx));
    *pending = None;
    Poll::Ready(result.map_err(io::Error::other)?)
}

fn write_size(remaining: usize, packet: usize) -> usize {
    let size = remaining.min(BULK);
    // End a short transfer with a short packet so Android's bulk read can complete.
    if size < BULK && size != 0 && size % packet == 0 {
        size - 1
    } else {
        size
    }
}

impl AsyncRead for Port {
    fn poll_read(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        output: &mut ReadBuf<'_>,
    ) -> Poll<io::Result<()>> {
        if output.remaining() == 0 {
            return Poll::Ready(Ok(()));
        }
        loop {
            let ready = self.buffered.fill_buf()?;
            if !ready.is_empty() {
                let size = ready.len().min(output.remaining());
                output.put_slice(&ready[..size]);
                self.buffered.consume(size);
                return Poll::Ready(Ok(()));
            }
            if self.incoming.is_none() {
                self.incoming = Some(self.submit(true, &[], BULK)?);
            }
            let bytes = ready!(poll_transfer(&mut self.incoming, cx))?;
            // A USB zero-length packet delimits a transfer, not the byte stream.
            self.buffered = Cursor::new(bytes);
        }
    }
}

impl AsyncWrite for Port {
    fn poll_write(
        mut self: Pin<&mut Self>,
        cx: &mut Context<'_>,
        bytes: &[u8],
    ) -> Poll<io::Result<usize>> {
        if bytes.is_empty() {
            return Poll::Ready(Ok(0));
        }
        ready!(poll_transfer(&mut self.outgoing, cx))?;
        let size = write_size(bytes.len(), self.output_packet_size);
        self.outgoing = Some(self.submit(false, &bytes[..size], size)?);
        Poll::Ready(Ok(size))
    }

    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        Poll::Ready(ready!(poll_transfer(&mut self.outgoing, cx)).map(drop))
    }

    fn poll_shutdown(self: Pin<&mut Self>, cx: &mut Context<'_>) -> Poll<io::Result<()>> {
        self.poll_flush(cx)
    }
}

#[cfg(test)]
#[path = "../../../tests/unit/host/usb_port.rs"]
mod tests;
