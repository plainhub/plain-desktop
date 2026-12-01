import { getFileName } from '@/lib/api/file'
import type { IMedia } from '@/lib/interfaces'

export function mediaFileName(item: Pick<IMedia, 'path' | 'title'>) {
  return item.path.startsWith('ph://') && item.title ? item.title : getFileName(item.path)
}

export function mediaDisplayTitle(item: Pick<IMedia, 'path' | 'title'>) {
  return item.title || (item.path.startsWith('ph://') ? '' : getFileName(item.path))
}
