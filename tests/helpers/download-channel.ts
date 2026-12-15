import type { DownloadEvent } from '@/lib/download-dir'

export class Channel {
  constructor(public onmessage: (event: DownloadEvent) => void) {}
}
