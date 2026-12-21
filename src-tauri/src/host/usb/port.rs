use super::{Device, platform::Bulk};
use std::{
    future::Future,
    io::{self, BufRead, Cursor},
    pin::Pin,
    task::{Context, Poll, ready},
};
use tokio::{
    io::{AsyncRead, AsyncWrite, ReadBuf},
    sync::oneshot,
};

const BULK: usize = 16 * 1024;
pub(super) type Transfer = oneshot::Receiver<io::Result<Vec<u8>>>;
pub(crate) struct Port {
    bulk: Bulk,
    incoming: Option<Transfer>,
    outgoing: Option<Transfer>,
    buffered: Cursor<Vec<u8>>,
}
impl Port {
    pub(super) fn open(device: &Device) -> Result<Self, &'static str> {
        Ok(Self {
            bulk: Bulk::open(device)?,
            incoming: None,
            outgoing: None,
            buffered: Cursor::default(),
        })
    }
}
#[cfg(any(test, not(target_os = "macos")))]
pub(super) fn complete(input: bool, mut data: Vec<u8>, count: usize) -> io::Result<Vec<u8>> {
    if count > data.len() || (!input && count != data.len()) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    data.truncate(if input { count } else { 0 });
    Ok(data)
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
                self.incoming = Some(self.bulk.submit(true, &[], BULK)?);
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
        let size = write_size(bytes.len(), self.bulk.output_packet_size);
        self.outgoing = Some(self.bulk.submit(false, &bytes[..size], size)?);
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
