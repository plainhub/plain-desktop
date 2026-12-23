import { computed, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import type { IBucket, IFilter } from '@/lib/interfaces'
import type { MediaType } from '@/hooks/media-route'
import { mediaGroups } from '@/lib/tag'
import { mediaFileFilters } from '@/lib/media/file-filters'
import { useDragDropUpload, useFileUpload } from '@/hooks/upload'
import { createBucketUploadTarget, getDefaultUploadDir } from '@/hooks/media-upload'
import { pickUploadDir } from '@/lib/upload/pick-upload-dir'
import { useRecentSelectedDirs } from './recent-selected-dirs'
import { addRecentDirectory } from '@/lib/recent-directories'
import { useVolumes } from '@/hooks/files'

export function useMediaPageUpload(dataType: MediaType, filter: Pick<IFilter, 'bucketId' | 'trash'>, buckets: Ref<IBucket[]>) {
  const name = mediaGroups[dataType]
  const fileFilter = mediaFileFilters[dataType]
  const mainStore = useMainStore()
  const tempStore = useTempStore()
  const { uploads } = storeToRefs(tempStore)
  const { t } = useI18n()

  const { dropping, fileDragEnter, fileDragLeave, dropFiles } = useDragDropUpload(uploads)

  const picker = {
    title: t('save_location'),
    initialPath: '',
    modalId: `upload-directory-picker-${name}`,
    getValue: () => mainStore.uploadDirs[name] ?? '',
    setValue: (v: string) => { mainStore.uploadDirs = { ...mainStore.uploadDirs, [name]: v } },
  }
  const uploadTarget = createBucketUploadTarget({ filter, buckets, picker })

  const { input: fileInput, upload: uploadFiles, uploadChanged } = useFileUpload(uploads, uploadTarget.resolveTargetDir)
  const { input: dirFileInput, upload: doUploadDir, uploadChanged: dirUploadChanged } = useFileUpload(uploads, uploadTarget.resolveTargetDir)

  const { storageVolumes } = useVolumes()
  const uploadDir = computed(() => {
    const bucketDir = uploadTarget.getSelectedBucketDir()
    if (bucketDir) return bucketDir
    const internalPath = storageVolumes.value.find((m) => m.driveType === 'INTERNAL_STORAGE')?.path ?? ''
    return mainStore.uploadDirs[name] || getDefaultUploadDir(dataType, internalPath) || tempStore.app.downloadsDir || ''
  })
  const uploadDirEditable = computed(() => !uploadTarget.getSelectedBucketDir())

  const history = useRecentSelectedDirs(false)
  const uploadMenu = computed(() => {
    const folders = addRecentDirectory(history.recentDirs.value, uploadDir.value)
    return {
      dir: uploadDir.value,
      fileFilter,
      editable: uploadDirEditable.value,
      folders,
      load: history.load,
      onUploadFiles: () => uploadFiles(uploadDir.value),
      onUploadDir: () => doUploadDir(uploadDir.value),
      async select(index: number) {
        const dir = folders[index]
        picker.setValue(dir)
        await history.remember(dir)
      },
      async chooseDirectory() {
        return !!await pickUploadDir({ ...picker, initialPath: uploadDir.value })
      },
    }
  })
  function onDrop(e: DragEvent) { dropFiles(e, () => Promise.resolve(uploadDir.value || undefined), (file) => fileFilter(file.name)) }

  return {
    fileInput, dirFileInput, uploadChanged, dirUploadChanged, dropping, fileDragEnter, fileDragLeave,
    onDrop, uploadMenu,
  }
}
