<template>
  <span class="thumb" :class="`count-${visibleCovers.length}`">
    <MediaThumbnail
      v-for="(cover, index) in visibleCovers" :key="cover.path" class="thumb-img"
      :class="{ wide: visibleCovers.length === 3 && index === 0 }"
      :priority="size === 'XS' ? 'low' : undefined" :src="cover.src" :thumb-hash="cover.thumbHash" @error="onCoverError(cover.src)"
    />
    <slot v-if="!visibleCovers.length" name="fallback">
      <i-material-symbols:folder-rounded />
    </slot>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { getFileId, getFileUrl } from '@/lib/api/file'
import type { IMediaBucketCover } from '@/lib/interfaces'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'

const props = defineProps<{ items: IMediaBucketCover[]; size: 'XS' | 'SM' }>()

const tempStore = useTempStore()
const { urlTokenKey } = storeToRefs(tempStore)

const thumbs = computed(() => props.items.slice(0, 4).map(cover => ({
  ...cover,
  src: getFileUrl(getFileId(urlTokenKey.value, cover.path), `&size=${props.size}&v=` + encodeURIComponent(cover.updatedAt)),
})))
const failedSources = ref<string[]>([])
const visibleCovers = computed(() => thumbs.value.filter(cover => !failedSources.value.includes(cover.src)))

function onCoverError(src: string) {
  failedSources.value = thumbs.value.map(cover => cover.src).filter(url => url === src || failedSources.value.includes(url))
}
</script>

<style lang="scss" scoped>
.thumb {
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
}
</style>
