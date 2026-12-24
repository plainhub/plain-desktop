import { DataType } from '@/lib/data'
import { isImage, isVideo } from '@/lib/file'
import type { ISource } from './types'

export function isImageSource(source?: ISource) {
  return !!source && (source.type === DataType.IMAGE || isImage(source.name))
}

export function isVideoSource(source: ISource) {
  return source.type !== DataType.IMAGE && isVideo(source.name)
}
