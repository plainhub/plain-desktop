<template>
  <div v-if="enabled" class="window-controls" :class="{ linux }" dir="ltr">
    <button type="button" :aria-label="$t('menu.minimize')" :title="$t('menu.minimize')" @click="win.minimize()">
      <i-material-symbols:remove-rounded v-if="linux" aria-hidden="true" />
      <span v-else aria-hidden="true">&#xE921;</span>
    </button>
    <button type="button" :aria-label="$t(maximized ? 'menu.restore_window' : 'menu.maximize_window')" :title="$t(maximized ? 'menu.restore_window' : 'menu.maximize_window')" @click="win.toggleMaximize()">
      <template v-if="linux">
        <i-material-symbols:filter-none-outline-rounded v-if="maximized" aria-hidden="true" />
        <i-material-symbols:crop-square-outline v-else aria-hidden="true" />
      </template>
      <span v-else aria-hidden="true">{{ maximized ? '\uE923' : '\uE922' }}</span>
    </button>
    <button type="button" class="close" :aria-label="$t('menu.close_window')" :title="$t('menu.close_window')" @click="win.close()">
      <i-material-symbols:close-rounded v-if="linux" aria-hidden="true" />
      <span v-else aria-hidden="true">&#xE8BB;</span>
    </button>
  </div>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import type { Window } from '@tauri-apps/api/window'

defineProps<{ linux: boolean }>()

let win: Window
const enabled = ref(false)
const maximized = ref(false)
let stopResize: (() => void) | undefined
let disposed = false

async function syncMaximized() {
  const value = await win.isMaximized()
  if (!disposed) maximized.value = value
}

onMounted(async () => {
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window')
    if (disposed) return
    win = getCurrentWindow()
    const unlisten = await win.onResized(() => syncMaximized().catch(console.error))
    if (disposed) return unlisten()
    stopResize = unlisten
    await syncMaximized()
    if (disposed) return
    // Only views with a functioning tab bar can replace the native caption.
    await win.setDecorations(false)
    if (disposed) {
      await win.setDecorations(true)
      return
    }
    enabled.value = true
  } catch (error) {
    console.error('Failed to enable the custom window caption', error)
    stopResize?.()
    stopResize = undefined
    await win?.setDecorations(true).catch(console.error)
  }
})

onUnmounted(() => {
  disposed = true
  stopResize?.()
  if (enabled.value) void win.setDecorations(true).catch(console.error)
})
</script>

<style scoped>
.window-controls {
  display: flex;
  flex: none;
  height: 100%;
  -webkit-app-region: no-drag;
}

button {
  width: 46px;
  padding: 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  font: 10px 'Segoe Fluent Icons', 'Segoe MDL2 Assets';
  user-select: none;
}

.linux button svg {
  display: block;
  margin: auto;
  width: 16px;
  height: 16px;
}

button:hover {
  background: var(--md-sys-color-surface-container-highest);
}

.close:hover {
  background: #c42b1c;
  color: white;
}
</style>
