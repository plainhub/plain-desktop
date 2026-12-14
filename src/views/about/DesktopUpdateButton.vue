<template>
  <v-filled-button v-if="available" @click="openAboutWindow(true)">{{ $t('update_button') }}</v-filled-button>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { listen } from '@tauri-apps/api/event'
import { openAboutWindow } from '@/lib/api/tauri-window'
import { invoke } from '@/lib/api/native-invoke'

const available = ref(false)
let timer: ReturnType<typeof setTimeout>
let active = true
let unlisten: (() => void) | undefined

async function check() {
  try {
    const result = await invoke<{ hasUpdate: boolean, nextCheckAt: number }>('check_desktop_update')
    if (!active) return
    available.value = result.hasUpdate
    timer = setTimeout(check, result.nextCheckAt - Date.now())
  } catch (error) {
    console.error('Desktop update check failed', error)
    if (active) timer = setTimeout(check, 86400000)
  }
}

onMounted(async () => {
  unlisten = await listen<boolean>('desktop-update-available', event => { available.value = event.payload })
  if (!active) return unlisten()
  await check()
})

onUnmounted(() => {
  active = false
  clearTimeout(timer)
  unlisten?.()
})
</script>
