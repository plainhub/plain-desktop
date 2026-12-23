<template>
  <VirtualList
    v-if="visible && pending.length" class="page-uploads" :class="{ thumbnails: preview }"
    data-key="id" :data-sources="pending" :keeps="16" :estimate-size="preview ? 160 : 72"
    :direction="preview ? 'horizontal' : 'vertical'"
  >
    <template #item="{ item }">
      <PageUploadItem :key="item.id" :item="item" :preview="preview" />
    </template>
  </VirtualList>
</template>

<script setup lang="ts">
import { ref, shallowRef, watch } from 'vue'
import { useTempStore, type IUploadItem } from '@/stores/temp'
import { usePageScope } from '@/hooks/page-scope'
import { directoryPathKey, joinPath } from '@/lib/file-path'
import VirtualList from '@/components/virtualscroll'
import PageUploadItem from './PageUploadItem.vue'

const props = defineProps<{ items: { path: string }[]; preview?: 'image' | 'video' }>()
const store = useTempStore()
const pending = shallowRef<IUploadItem[]>([])
const visible = ref(false)

usePageScope(scope => {
  visible.value = true
  pending.value = pending.value.filter(item => item.status !== 'CANCELED' && item.status !== 'done')
  scope.onDispose(() => { visible.value = false })
  scope.onDispose(watch(() => store.uploads, (uploads, previous) => {
    if (uploads.length > previous.length) {
      pending.value = [...uploads.slice(previous.length), ...pending.value]
    } else {
      const retained = new Set(uploads)
      pending.value = pending.value.filter(item => retained.has(item))
    }
  }, { flush: 'sync' }))
  scope.onDispose(watch(() => props.items, (items, previous) => {
    if (!pending.value.length) return
    const paths = new Set(items.map(item => directoryPathKey(item.path)))
    for (const item of previous) paths.delete(directoryPathKey(item.path))
    pending.value = pending.value.filter(item => item.status !== 'done' &&
      !(item.status === 'saving' && paths.has(directoryPathKey(joinPath(item.dir, item.file.name)))))
  }))
})
</script>

<style scoped lang="scss">
.page-uploads {
  flex: none;
  max-height: 40%;
  overflow: auto;
  margin-inline: 16px;
  margin-bottom: 8px;
  --transfer-color: var(--md-sys-color-primary);
  --track: var(--md-sys-color-surface-container-highest);
}
.thumbnails :deep(.wrap) {
  display: flex;
  width: max-content;
}
.page-uploads + :deep(:is(.scroll-content, .scroller-wrapper) .no-data-placeholder:not(:has(button))) {
  display: none;
}
</style>
