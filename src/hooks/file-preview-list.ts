import { useFileAudio } from '@/hooks/file-audio'
import { onActivated, onDeactivated, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { getFileUrlByPath } from '@/lib/api/file'
import { getTextFileId } from '@/lib/api/text-file'
import { openUrl } from '@/lib/browser'
import type { IFile } from '@/lib/file'
import { useDownload, useFileLightbox } from '@/hooks/files'
import { useSelectable } from '@/hooks/list'
import { useFilesKeyEvents } from '@/hooks/key-events'
import { useFileOpen } from '@/hooks/file-open'

export function useFilePreviewList(items: Ref<IFile[]>, readOnly = false) {
  const { urlTokenKey } = storeToRefs(useTempStore())
  const downloads = useDownload(urlTokenKey)
  const selection = useSelectable(items)
  const { keyDown, keyUp } = useFilesKeyEvents(selection.selectAll, selection.clearSelection, () => {})
  onActivated(() => {
    window.addEventListener('keydown', keyDown)
    window.addEventListener('keyup', keyUp)
  })
  onDeactivated(() => {
    window.removeEventListener('keydown', keyDown)
    window.removeEventListener('keyup', keyUp)
  })

  const view = useFileLightbox(items, readOnly)
  const player = useFileAudio()
  const { openFile } = useFileOpen({
    items,
    getName: (item) => item.name,
    openTextFile: (item) => {
      const id = getTextFileId(urlTokenKey.value, item.path)
      openUrl(`/text-file?id=${encodeURIComponent(id)}`)
    },
    openBrowserFile: (item) => window.open(getFileUrlByPath(urlTokenKey.value, item.path), '_blank'),
    playAudio: (item) => player.play(item),
    viewMedia: (_items, file) => view(file),
    download: (item) => downloads.downloadFile(item.path, item.name),
  })

  return {
    selection,
    ...downloads,
    openFile: (item: IFile) => {
      if (!readOnly || !item.isDir) openFile(item)
    },
  }
}

export type FilePreviewList = ReturnType<typeof useFilePreviewList>
