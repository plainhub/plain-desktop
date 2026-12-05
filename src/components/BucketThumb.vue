<template>
  <span class="thumb" :class="`count-${visibleCovers.length}`">
    <MediaThumbnail
      v-for="cover in thumbs" :key="cover.path" class="thumb-img"
      :class="{ pending: !visibleCovers.includes(cover), wide: visibleCovers.length === 3 && visibleCovers[0] === cover }"
      :src="cover.src" :thumb-hash="cover.thumbHash" @load="onCoverLoad(cover.src)"
    />
    <i-material-symbols:folder-rounded v-if="!visibleCovers.length" />
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { getFileId, getFileUrl } from '@/lib/api/file'
import type { IMediaBucketCover } from '@/lib/interfaces'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'

const props = defineProps<{ items: IMediaBucketCover[]; size: 'XS' | 'SM'; availableOnly?: boolean }>()

const tempStore = useTempStore()
const { urlTokenKey } = storeToRefs(tempStore)

const thumbs = computed(() => props.items.slice(0, 4).map(cover => ({
  ...cover,
  src: getFileUrl(getFileId(urlTokenKey.value, cover.path), `&size=${props.size}&v=` + encodeURIComponent(cover.updatedAt)),
})))
const loadedSources = ref<string[]>([])
const visibleCovers = computed(() => props.availableOnly ? thumbs.value.filter(cover => loadedSources.value.includes(cover.src)) : thumbs.value)

function onCoverLoad(src: string) {
  if (!props.availableOnly) return
  loadedSources.value = thumbs.value.map(cover => cover.src).filter(url => url === src || loadedSources.value.includes(url))
}
</script>

<style lang="scss" scoped>
.thumb {
  position: relative;
  flex-shrink: 0;
  width: 40px;
  height: 40px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-template-rows: repeat(2, minmax(0, 1fr));
  gap: 2px;
  border-radius: 10px;
  overflow: hidden;
  background: color-mix(in srgb, var(--md-sys-color-primary) 12%, transparent);

  &.count-1 {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }

  &.count-2 {
    grid-template-rows: minmax(0, 1fr);
  }

  &.count-0 {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 22px;
    color: var(--md-sys-color-on-surface-variant);
  }

  .thumb-img {
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }

  .wide {
    grid-column: 1 / -1;
  }

  .pending {
    position: absolute;
    inset: 0;
    visibility: hidden;
  }
}
</style>
