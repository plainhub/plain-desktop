<template>
  <Lightbox popup />
</template>

<script setup lang="ts">
import { DataType } from '@/lib/data'
import { canView } from '@/lib/file'
import { onMounted, onBeforeUnmount, watch } from 'vue'
import { useOpenMedia } from '@/hooks/open-media'
import { useTempStore } from '@/stores/temp'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import type { ISource } from '@/components/lightbox/types'
import { setWindowDeviceName } from '@/lib/api/tauri-window'
import { createNativeResourceOwner, isNativeResourceUrl } from '@/hooks/native-resource-url'

const tempStore = useTempStore()
const { open } = useOpenMedia()
const { t } = useI18n()
let active = true
const resources = createNativeResourceOwner()

async function parseSource(): Promise<ISource | null> {
  const params = new URLSearchParams(window.location.search)
  let src = params.get('src') ?? ''
  const name = params.get('name') ?? ''
  const origin = params.get('imageOrigin')
  const imageOrigin = origin === 'web' || origin === 'attachment' ? origin : undefined
  const path = params.get('path') ?? (imageOrigin ? '' : src)
  if (imageOrigin === 'web' && !/^https?:\/\//i.test(src)) throw new Error('Expected a web image URL')
  if (!imageOrigin && name && !canView(name)) throw new Error('Unsupported preview format')
  if (!src && !path) return null
  if (!src || isNativeResourceUrl(src)) {
    if (!path || isNativeResourceUrl(path)) throw new Error('Native preview requires the original file reference')
    src = await resources.url(path)
    if (!src) throw new Error('Native preview is unavailable in this window')
    if (!active) return null
  }
  const num = (k: string) => {
    const v = params.get(k)
    return v == null ? 0 : Number(v)
  }
  const bool = (k: string) => params.get(k) === '1'
  const source: ISource = {
    src,
    path,
    name,
    size: num('size'),
    durationMs: num('durationMs'),
    fileId: params.get('fileId') ?? undefined,
    extension: params.get('ext') ?? undefined,
    thumbnail: params.get('thumbnail') ?? undefined,
    imageOrigin,
    type: imageOrigin ? DataType.IMAGE : undefined,
    viewOriginImage: bool('origin'),
    isFromChat: true,
  }
  return source
}

function inTauri() {
  return __IS_TAURI__
}

onMounted(async () => {
  try {
    const source = await parseSource()
    if (!source || !active) return
    open(0, [source], !!source.imageOrigin)
    if (inTauri()) await setWindowDeviceName(source.name || 'Preview')
  } catch (error) {
    await resources.dispose()
    if (active) {
      console.warn('Media preview could not be opened', error)
      toast(t('failed_to_load_file'), 'error')
    }
  }
})

onBeforeUnmount(() => {
  active = false
  void resources.dispose()
  if (tempStore.lightbox.sources.length === 1) {
    tempStore.lightbox = { sources: [], visible: false, index: -1, readOnly: false }
  }
})

watch(
  () => tempStore.lightbox.visible,
  (visible) => {
    if (!visible && inTauri()) {
      window.close()
    }
  }
)
</script>


