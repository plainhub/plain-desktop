import { computed, type Ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'
import { useMainStore } from '@/stores/main'
import { useTempStore } from '@/stores/temp'
import type { IBucket, IFilter } from '@/lib/interfaces'
import { type DataType } from '@/lib/data'
import { useDragDropUpload, useFileUpload } from '@/hooks/upload'
import { createBucketUploadTarget, getDefaultUploadDir } from '@/hooks/media-upload'
import { pickUploadDir } from '@/lib/upload/pick-upload-dir'
import { useRecentSelectedDirs } from './recent-selected-dirs'
import { addRecentDirectory } from '@/lib/recent-directories'
import { useVolumes } from '@/hooks/files'

export interface MediaPageUploadOptions {
  dataType: DataType
  filter: Pick<IFilter, 'bucketId' | 'trash'>
  buckets: Ref<IBucket[]>
  fileFilter: (name: string) => boolean
  uploadModalId: string
  uploadStorageKey: string
}

export function useMediaPageUpload(options: MediaPageUploadOptions) {
  const mainStore = useMainStore()
  const tempStore = useTempStore()
  const { uploads } = storeToRefs(tempStore)
  const { t } = useI18n()

  const { dropping, fileDragEnter, fileDragLeave, dropFiles } = useDragDropUpload(uploads)

  const picker = {
    title: t('save_location'),
    initialPath: '',
    modalId: options.uploadModalId,
    getValue: () => mainStore.uploadDirs[options.uploadStorageKey] ?? '',
    setValue: (v: string) => { mainStore.uploadDirs = { ...mainStore.uploadDirs, [options.uploadStorageKey]: v } },
  }
  const uploadTarget = createBucketUploadTarget({ filter: options.filter, buckets: options.buckets, picker })

  const { input: fileInput, upload: uploadFiles, uploadChanged } = useFileUpload(uploads, uploadTarget.resolveTargetDir)
  const { input: dirFileInput, upload: doUploadDir, uploadChanged: dirUploadChanged } = useFileUpload(uploads, uploadTarget.resolveTargetDir)

  const { storageVolumes } = useVolumes()
  const uploadDir = computed(() => {
    const bucketDir = uploadTarget.getSelectedBucketDir()
    if (bucketDir) return bucketDir
    const internalPath = storageVolumes.value.find((m) => m.driveType === 'INTERNAL_STORAGE')?.path ?? ''
    return mainStore.uploadDirs[options.uploadStorageKey] || getDefaultUploadDir(options.dataType, internalPath) || tempStore.app.downloadsDir || ''
  })
  const uploadDirEditable = computed(() => !uploadTarget.getSelectedBucketDir())

  const history = useRecentSelectedDirs(false)
  const uploadMenu = computed(() => {
    const folders = addRecentDirectory(history.recentDirs.value, uploadDir.value)
    return {
      dir: uploadDir.value,
      editable: uploadDirEditable.value,
      folders,
      load: history.load,
      onUploadFiles: uploadFilesClick,
      onUploadDir: uploadDirClick,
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
  function uploadFilesClick() { uploadFiles(uploadDir.value) }
  function uploadDirClick() { doUploadDir(uploadDir.value) }
  function dropFiles2(e: DragEvent) { dropFiles(e, () => Promise.resolve(uploadDir.value || undefined), (file) => options.fileFilter(file.name)) }

  return {
    fileInput, dirFileInput, uploadChanged, dirUploadChanged, dropping, fileDragEnter, fileDragLeave,
    uploadFilesClick, uploadDirClick, dropFiles2, uploadDir, uploadMenu,
  }
}
