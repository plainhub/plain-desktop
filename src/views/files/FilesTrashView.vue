<template>
  <div class="top-app-bar">
    <v-checkbox touch-target="wrapper" :checked="allChecked" :indeterminate="!allChecked && checked" @change="toggleAllChecked" />
    <div class="title">
      <span>{{ selectedIds.length ? $t('x_selected', { count: selectedIds.length }) : $t('trash') }}</span>
      <FileTrashActions v-if="selectedIds.length" bulk :busy="!availableSelection.length"
        :restoring="actions.has('bulkRestore')" :deleting="actions.has('bulkDelete')"
        @restore="apply(availableSelection, 'restore', true)" @delete="confirm(availableSelection, $event, true)" />
    </div>
  </div>
  <div class="scroller-wrapper">
    <div class="scroller main-list">
      <div v-if="items.length" role="list">
        <FilePreviewListItem
          v-for="(item, index) in items" :key="item.id" role="listitem"
          :item="item" :index="index" :is-phone="compact" :list="list"
        >
          <template #actions>
            <FileTrashActions :busy="busyPaths.has(item.path)"
              :restoring="busyPaths.get(item.path) === 'restore'" :deleting="busyPaths.get(item.path) === 'delete'"
              @restore="apply([item.path], 'restore')" @delete="confirm([item.path], $event)" />
          </template>
        </FilePreviewListItem>
      </div>
      <NoDataPlaceholder v-else :placeholder-key="listError" :loading="loading" :access="app.access" :device-type="app.deviceType" feature="FILES" />
    </div>
  </div>
  <delete-confirm-popup
    :model-value="pending !== null" :anchor="pending?.anchor ?? ''" :count="pending?.paths.length ?? 0"
    @update:model-value="!$event && close()" @confirm="purgeConfirmed" />
</template>

<script setup lang="ts">
import { useCompactLayout } from '@/hooks/panel-layout'
import { computed, onActivated, onDeactivated, reactive, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { GqlError } from '@/lib/api/gql-error'
import emitter from '@/plugins/eventbus'
import { gqlFetch, getGraphqlContextKey } from '@/lib/api/gql-client'
import { trashedFilesGQL } from '@/lib/api/query'
import { restoreFilesGQL, deleteFilesGQL } from '@/lib/api/mutation'
import { waitForFileTask } from '@/lib/api/file-tasks'
import { subscribeFileTrash } from '@/hooks/file-trash'
import { useListConfirmation } from '@/hooks/list'
import { useListError } from '@/hooks/list-error'
import { showActionError } from '@/hooks/show-action-error'

import type { GqlResultType } from '@/lib/api/graphql/operations'
import { enrichFile, type IFile } from '@/lib/file'
import { useFilePreviewList } from '@/hooks/file-preview-list'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import FilePreviewListItem from './FilePreviewListItem.vue'
import FileTrashActions from './FileTrashActions.vue'

type TrashItem = GqlResultType<'trashedFilesGQL'>['trashedFiles'][number]
const compact = useCompactLayout()
const { app } = storeToRefs(useTempStore())
const items = ref<(IFile & Pick<TrashItem, 'childCount'>)[]>([])
const { listError, setListError } = useListError(items)
const list = useFilePreviewList(items, true)
const { selectedIds, selectedIdSet, checked, allChecked, toggleAllChecked, clearSelection } = list.selection
type Action = 'restore' | 'delete'
const busyPaths = reactive(new Map<string, Action | 'bulkRestore' | 'bulkDelete' | 'background'>())
const actions = computed(() => new Set(busyPaths.values()))
const availableSelection = computed(() => selectedIds.value.filter((path) => !busyPaths.has(path)))
const paths = computed(() => new Set(items.value.map((item) => item.path)))
const { pending, open, close } = useListConfirmation<{ paths: string[]; anchor: string; bulk: boolean }>((target) =>
  target.paths.every((path) => paths.value.has(path) && !busyPaths.has(path))
  && (!target.bulk || (target.paths.length === availableSelection.value.length && target.paths.every((path) => selectedIdSet.value.has(path)))),
)
const loading = ref(true)
let active = false
let version = 0
let release: () => void

function canSubmit(paths: string[]) {
  return paths.length > 0 && paths.every((path) => !busyPaths.has(path))
}

function confirm(paths: string[], anchor: string, bulk = false) {
  if (!canSubmit(paths)) return
  open({ paths: [...paths], anchor, bulk })
}

function purgeConfirmed() {
  const target = pending.value
  if (!target) return
  close()
  return apply(target.paths, 'delete', target.bulk)
}

async function refresh() {
  const request = ++version
  loading.value = true
  setListError('')
  try {
    const rows: TrashItem[] = []
    while (request === version) {
      const response = await gqlFetch<{ trashedFiles: TrashItem[] }>(trashedFilesGQL, { offset: rows.length, limit: 200 })
      if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
      const page = response.data!.trashedFiles
      rows.push(...page)
      if (page.length < 200) break
    }
    if (request !== version) return
    items.value = rows.map(enrichFile)
  } catch (error) {
    if (request !== version) return
    if (error instanceof GqlError && error.code === AccessErrorCode.NoPermission) {
      setListError(error.code)
    } else {
      showActionError(error)
    }
  } finally {
    if (request === version) loading.value = false
  }
}

async function apply(paths: string[], action: Action, bulk = false) {
  if (!canSubmit(paths)) return
  const purge = action === 'delete'
  const button = bulk ? (purge ? 'bulkDelete' : 'bulkRestore') : action
  for (const path of paths) busyPaths.set(path, button)
  try {
    const context = getGraphqlContextKey()
    const response = await gqlFetch(purge ? deleteFilesGQL : restoreFilesGQL, { paths }, { dedupe: false })
    if (response.errors?.length) throw GqlError.fromGraphql(response.errors[0])
    const receipt = purge ? response.data?.deleteFiles : response.data?.restoreFiles
    if (!receipt || context !== getGraphqlContextKey()) return
    if (receipt.status === 'ERROR') throw new Error(receipt.error)
    if (bulk) {
      const submitted = new Set(paths)
      selectedIds.value = selectedIds.value.filter(id => !submitted.has(id))
    }
    if (receipt.status === 'DONE') return
    for (const path of paths) busyPaths.set(path, 'background')
    emitter.emit('transfer_accepted')
    const task = await waitForFileTask(receipt)
    if (context !== getGraphqlContextKey()) return
    if (!task && active) await refresh()
    if (task?.status === 'ERROR') throw new Error(task.error)
  } catch (error) { showActionError(error) }
  finally {
    for (const path of paths) busyPaths.delete(path)
  }
}

onActivated(() => {
  active = true
  release = subscribeFileTrash(refresh)
  if (!app.value.access.includes('FILES')) void refresh()
})
onDeactivated(() => {
  active = false
  version++
  release()
  items.value = []
  clearSelection()
  close()
})
</script>
