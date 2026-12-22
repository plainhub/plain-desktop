import { chatAttachmentThumbnail } from '@/lib/api/file-action'
import { fileThumbUrl, mediaThumbUrl } from '@/lib/file'
import type { ISource } from '../types'

export function previewThumbnail(source: ISource, key: Uint8Array | null) {
  if (source.thumbnail) return source.thumbnail
  if (source.path.startsWith('fsid:')) return chatAttachmentThumbnail(source.src)
  if (source.src.startsWith('blob:') || source.src.startsWith('data:')) return source.src
  if (source.fileId && source.data?.updatedAt) return mediaThumbUrl(source.fileId, source.data.updatedAt)
  if (source.updatedAt || !source.src) return fileThumbUrl(key, { ...source, isDir: false, updatedAt: source.updatedAt ?? '' })
  return source.src + '&size=SM'
}
