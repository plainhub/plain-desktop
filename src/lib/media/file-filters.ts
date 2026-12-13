import { isAudio, isDoc, isImage, isVideo } from '@/lib/file'

export const mediaFileFilters = { AUDIO: isAudio, DOC: isDoc, IMAGE: isImage, VIDEO: isVideo }
