import type { DataType } from '@/lib/data'
import type { GqlResultType } from '@/lib/api/graphql/operations'

export type LightboxMove = GqlResultType<'moveMediaItemsGQL'>['moveMediaItems']['moved'][number] & { bucketId: string }

export interface IImgState {
  width: number
  maxScale: number
}

export interface IImgWrapperState {
  scale: number
  lastScale: number
  rotateDeg: number
  top: number
  left: number
  lastX: number
  lastY: number
}

export interface IStatus {
  loadError: boolean
  loading: boolean
  dragging: boolean
  gesturing: boolean
}

export interface ISource {
  remote?: boolean
  previewIdentity?: string
  imageOrigin?: 'web' | 'attachment'
  src: string
  playbackUrl?: string // URL the <video> actually loads (uses action=transcode for HEVC fallback)
  transcoded?: boolean // playbackUrl is a server-side H.264 transcode of an HEVC source
  viewOriginImage?: boolean
  path: string // file path
  name: string
  deviceName?: string
  size: number
  durationMs: number
  updatedAt?: string
  trashed?: boolean
  type?: DataType
  fileId?: string
  extension?: string
  thumbnail?: string // video thumbnail
  summary?: string   // text file summary
  data?: any // video, audio, image item
  isFromChat?: boolean // whether the source is from chat components
}

export type IndexChangeAction = 'on-prev' | 'on-next' | 'on-prev-click' | 'on-next-click'
export type IndexChangeActions = IndexChangeAction | IndexChangeAction[]
