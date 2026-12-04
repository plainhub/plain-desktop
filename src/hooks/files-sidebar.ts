import { showActionError } from '@/hooks/show-action-error'
import router, { replacePath } from '@/plugins/router'
import { useMainStore } from '@/stores/main'
import { computed, reactive, ref, watch } from 'vue'
import { directoryPathKey, directoryWithinRoot, findDirectoryVolume, getFileName, normalizeDirectoryPath } from '@/lib/file-path'
import { buildQuery } from '@/lib/search'
import type { IFileFilter, IFavoriteFolder, Volume } from '@/lib/interfaces'
import { useSearch } from '@/hooks/files'
import { decodeBase64, encodeBase64 } from '@/lib/strutil'
import { useI18n } from 'vue-i18n'
import { initMutation, removeFavoriteFolderGQL, setFavoriteFolderAliasGQL, setVolumeNameGQL } from '@/lib/api/mutation'
import toast from '@/components/toaster'
import emitter from '@/plugins/eventbus'
import { useVolumes, useFavoriteFolders } from '@/hooks/files'
import { DriveType } from '@/lib/status'
import { getStorageVolumeTitle } from '@/lib/volumes'
import { formatFileSize } from '@/lib/format'
import { hasStorageCapacity, sortVolumes, storageUsedPercent, storageCountText } from '@/lib/storage'
import { openModal } from '@/components/modal'
import EditValueModal from '@/components/EditValueModal.vue'

export interface LinkItem {
  rootPath: string
  fullPath: string
  type: string
  title: string
  isChecked: boolean
  isFavoriteFolder: boolean
  count?: string
  usedPercent?: number
  showProgress?: boolean
}

export function useFilesSidebar() {
  const mainStore = useMainStore()
  const { t } = useI18n()
  const { storageVolumes } = useVolumes()
  const { favoriteFolders } = useFavoriteFolders()
  const { parseQ } = useSearch()

  const filter = reactive<IFileFilter>({ showHidden: false, type: '', rootPath: '', text: '', parent: '' })
  const parent = ref('')
  const quickRoute = computed(() => router.currentRoute.value.path)
  const favoriteMenuVisible = ref(false)
  const selectedFavorite = ref<LinkItem | null>(null)
  const volumeMenuVisible = ref(false)
  const selectedVolume = ref<LinkItem | null>(null)

  // Mutations
  const { mutate: removeFavoriteFolderMutation, onDone: onRemoveDone } = initMutation({
    document: removeFavoriteFolderGQL,
  }, showActionError)
  onRemoveDone(() => emitter.emit('refetch_favorite_folders'))

  const { mutate: setAliasMutation, onDone: onAliasDone } = initMutation({
    document: setFavoriteFolderAliasGQL,
  }, showActionError)
  onAliasDone(() => emitter.emit('refetch_favorite_folders'))

  function showFavoriteMenu(item: LinkItem) {
    selectedFavorite.value = item
    const anchorElement = document.getElementById('favorite-' + item.fullPath)
    document.dispatchEvent(new CustomEvent('dropdown-toggle', { detail: { exclude: anchorElement } }))
    favoriteMenuVisible.value = true
  }

  function removeFavoriteFolder(item: LinkItem) {
    removeFavoriteFolderMutation({ fullPath: item.fullPath })
      .then(result => { if (result) toast(t('removed')) })
  }

  function openSetFavoriteAlias() {
    const item = selectedFavorite.value
    if (!item) return
    const current = favoriteFolders.value.find((f) => f.fullPath === item.fullPath)
    const currentAlias = (current?.alias || '').trim()
    const mutationFactory = () => {
      const m = initMutation({ document: setFavoriteFolderAliasGQL }, showActionError)
      m.onDone(() => emitter.emit('refetch_favorite_folders'))
      return m
    }
    openModal(EditValueModal, {
      title: t('name'), placeholder: item.title || '',
      value: currentAlias || '', mutation: mutationFactory,
      getVariables: (value: string) => ({ fullPath: item.fullPath, alias: (value || '').trim() }),
    })
  }

  function showVolumeMenu(item: LinkItem) {
    selectedVolume.value = item
    const anchorElement = document.getElementById('volume-' + item.fullPath)
    document.dispatchEvent(new CustomEvent('dropdown-toggle', { detail: { exclude: anchorElement } }))
    volumeMenuVisible.value = true
  }

  function openSetVolumeName() {
    const item = selectedVolume.value
    if (!item) return
    const mount = storageVolumes.value.find((entry) => entry.mountPoint === item.fullPath)
    if (!mount || mount.driveType === DriveType.APP) return
    openModal(EditValueModal, {
      title: t('name'), placeholder: item.title,
      value: mount.name, allowEmpty: true, borderless: true,
      mutation: () => initMutation({ document: setVolumeNameGQL }, showActionError),
      getVariables: (value: string) => ({ id: mount.id, name: value.trim() }),
    })
  }

  // Link computation
  function generateFavoriteDisplayTitle(favoriteFolder: IFavoriteFolder, mount?: Volume): string {
    const alias = (favoriteFolder.alias || '').trim()
    if (alias) return alias
    const rootName = mount ? getStorageVolumeTitle(mount, t) : favoriteFolder.rootPath
    const root = normalizeDirectoryPath(favoriteFolder.rootPath)
    const full = normalizeDirectoryPath(favoriteFolder.fullPath)
    const relativePath = directoryWithinRoot(full, root) ? full.slice(root.length).replace(/^\//, '') : getFileName(full)
    return relativePath ? `${rootName}/${relativePath}` : rootName
  }

  const links = computed(() => {
    const longestMatchPath = quickRoute.value === '/files' ? findDirectoryVolume(parent.value, [
      ...storageVolumes.value,
      ...favoriteFolders.value.map(folder => ({ mountPoint: folder.fullPath })),
    ])?.mountPoint : undefined
    const result: LinkItem[] = [{ rootPath: '', fullPath: '', type: 'RECENTS', title: t('recents'), isChecked: quickRoute.value === '/files/recent', isFavoriteFolder: false },
      { rootPath: '', fullPath: '', type: 'TRASH', title: t('trash'), isChecked: quickRoute.value === '/files/trash', isFavoriteFolder: false }]

    sortVolumes(storageVolumes.value).forEach((m) => {
      const mp = m.mountPoint
      if (!mp) return
      const showProgress = hasStorageCapacity(m)
      result.push({
        rootPath: mp, fullPath: mp, type: m.driveType || '',
        title: getStorageVolumeTitle(m, t),
        isChecked: longestMatchPath === mp, isFavoriteFolder: false,
        count: m.totalBytes == null
          ? (m.usedBytes == null ? t('calculating') : formatFileSize(m.usedBytes))
          : storageCountText(m, t),
        usedPercent: showProgress ? storageUsedPercent(m.usedBytes, m.totalBytes) : undefined,
        showProgress,
      })
    })

    favoriteFolders.value.forEach((folder: IFavoriteFolder) => {
      const root = directoryPathKey(folder.rootPath)
      const mount = storageVolumes.value.find(m => directoryPathKey(m.mountPoint) === root)
      result.push({
        rootPath: folder.rootPath, fullPath: folder.fullPath,
        type: mount?.driveType ?? '',
        title: generateFavoriteDisplayTitle(folder, mount),
        isChecked: longestMatchPath === folder.fullPath, isFavoriteFolder: true,
      })
    })

    return result
  })

  const quickLinks = computed(() => links.value.filter((it) => !it.fullPath))
  const volumeLinks = computed(() => links.value.filter((it) => !!it.fullPath && !it.isFavoriteFolder))
  const favoriteLinks = computed(() => links.value.filter((it) => it.isFavoriteFolder))

  function percentClass(p?: number) {
    return Math.round(p || 0) >= 85 ? 'warn' : ''
  }

  function openLink(link: LinkItem) {
    if (link.type === 'TRASH') { replacePath(mainStore, '/files/trash'); return }
    if (link.type === 'RECENTS') { replacePath(mainStore, '/files/recent'); return }
    const fields: { name: string; op: string; value: string }[] = [
      { name: 'parent', op: '', value: link.fullPath },
      { name: 'type', op: '', value: link.type },
      { name: 'root_path', op: '', value: link.rootPath },
    ]
    if (mainStore.fileShowHidden) fields.push({ name: 'show_hidden', op: '', value: 'true' })
    replacePath(mainStore, `/files?q=${encodeBase64(buildQuery(fields))}`)
  }

  function updateActive() {
    const route = router.currentRoute.value
    if (route.path !== '/files') return
    const q = decodeBase64(route.query.q?.toString() ?? '')
    parseQ(filter, q)
    parent.value = filter.parent
  }

  updateActive()
  watch(() => router.currentRoute.value.fullPath, () => updateActive())

  return {
    quickLinks, volumeLinks, favoriteLinks,
    favoriteMenuVisible, selectedFavorite, volumeMenuVisible, selectedVolume,
    openLink, showFavoriteMenu, removeFavoriteFolder, openSetFavoriteAlias, showVolumeMenu, openSetVolumeName, percentClass,
  }
}
