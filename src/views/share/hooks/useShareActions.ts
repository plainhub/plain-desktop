import { provideFileAudio } from '@/hooks/file-audio'
import { FileAction } from '@/lib/api/file-action'
import { computed, ref, type Ref } from 'vue'
import { download, getFileExtension } from '@/lib/api/file'
import { canView } from '@/lib/file'
import type { ISource } from '@/components/lightbox/types'
import { useOpenMedia } from '@/hooks/open-media'
import { useFileOpen } from '@/hooks/file-open'
import { openUrl } from '@/lib/browser'
import { getSharedDirUrl, getSharedFileId, getSharedFileUrl, type SharedFile, type SharedInfo } from '@/lib/api/guest'

export function useShareActions(
  sharedId: Ref<string>,
  info: Ref<SharedInfo | null>,
  entries: Ref<SharedFile[]>,
  navigateTo: (path: string) => void,
) {
  const player = provideFileAudio(path => getSharedFileUrl(info.value!.urlToken, sharedId.value, path))
  const thumbErrorIds = ref<string[]>([])
  const extErrorIds = ref<string[]>([])

  function fileUrl(entry: SharedFile, query: string = ''): string {
    return getSharedFileUrl(info.value!.urlToken, sharedId.value, entry.relativePath, query)
  }

  function entryExt(entry: SharedFile): string {
    return getFileExtension(entry.name)
  }

  function thumbSrc(entry: SharedFile): string {
    return getSharedFileUrl(info.value!.urlToken, sharedId.value, entry.relativePath, '&size=SM')
  }

  function onThumbError(relativePath: string) {
    thumbErrorIds.value.push(relativePath)
  }

  function onExtError(ext: string) {
    extErrorIds.value.push(ext)
  }

  function toSource(entry: SharedFile): ISource {
    return { src: fileUrl(entry), path: entry.relativePath, name: entry.name, size: entry.size, durationMs: 0 }
  }

  function downloadEntry(entry: SharedFile) {
    const url = entry.isDir
      ? getSharedDirUrl(info.value!.urlToken, sharedId.value, entry.relativePath)
      : getSharedFileUrl(info.value!.urlToken, sharedId.value, entry.relativePath, '', FileAction.Download)
    download(url, entry.isDir ? `${entry.name}.zip` : entry.name)
  }

  const media = computed(() => info.value ? entries.value.filter(it => !it.isDir && canView(it.name)).map(toSource) : [])
  const { open: openMedia } = useOpenMedia(media, { readOnly: true })

  const { openFile } = useFileOpen<SharedFile>({
    items: entries,
    playAudio: entry => player.play({ path: entry.relativePath, name: entry.name, size: entry.size }),
    getName: (item) => item.name,
    openTextFile: (entry) => {
      const fileId = getSharedFileId(info.value!.urlToken, sharedId.value, entry.relativePath)
      openUrl(`/text-file?id=${encodeURIComponent(fileId)}&sid=${encodeURIComponent(sharedId.value)}`)
    },
    openBrowserFile: (entry) => window.open(fileUrl(entry), '_blank', 'noopener'),
    viewMedia: (_items, file) => openMedia(media.value.findIndex(source => source.path === file.relativePath)),
    download: downloadEntry,
  })

  function onItemClick(entry: SharedFile) {
    if (entry.isDir) navigateTo(entry.relativePath)
    else openFile(entry)
  }

  return {
    player,
    thumbErrorIds,
    extErrorIds,
    entryExt,
    thumbSrc,
    onThumbError,
    onExtError,
    downloadEntry,
    onItemClick,
  }
}
