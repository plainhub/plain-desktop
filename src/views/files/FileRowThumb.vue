<template>
  <div class="image image-container">
    <FileThumb draggable="false" :is-dir="item.isDir" :thumb-url="thumbUrl" :extension="item.extension" />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { fileThumbUrl, type IFile } from '@/lib/file'
import { useTempStore } from '@/stores/temp'

const props = defineProps<{ item: IFile }>()
const temp = useTempStore()
const thumbUrl = computed(() => fileThumbUrl(temp.urlTokenKey, props.item))
</script>
