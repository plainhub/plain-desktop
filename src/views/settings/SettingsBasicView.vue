<template>
  <div class="scroll-content basic-settings">
    <template v-if="isLocalMode()">
      <section class="settings-group">
        <h3 class="section-title">{{ $t('basic_settings.backup_restore') }}</h3>
        <div class="card">
          <div class="settings-row">
            <i-lucide:database />
            <div><strong>{{ $t('basic_settings.backup_title') }}</strong><p>{{ $t('basic_settings.backup_desc') }}</p></div>
            <v-filled-button :disabled="!!busy" :loading="busy === 'backup'" @click="backup">{{ $t('basic_settings.backup') }}…</v-filled-button>
          </div>
          <div class="settings-row">
            <i-material-symbols:unarchive-outline-rounded />
            <div><strong>{{ $t('basic_settings.restore_title') }}</strong><p>{{ $t('basic_settings.restore_desc') }}</p></div>
            <v-outlined-button :disabled="!!busy || restoreReady" :loading="busy === 'restore'" @click="pickRestore">{{ $t('basic_settings.restore') }}…</v-outlined-button>
          </div>
        </div>
      </section>
      <section class="settings-group">
        <h3 class="section-title">{{ $t('basic_settings.storage') }}</h3>
        <div class="card settings-row">
          <i-lucide:trash-2 />
          <div><strong>{{ $t('basic_settings.cache') }}<template v-if="size !== undefined"> · {{ formatFileSize(size) }}</template></strong><p>{{ $t(cacheConfirming ? 'basic_settings.confirm_clear_cache' : 'basic_settings.cache_desc') }}</p></div>
          <div v-if="cacheConfirming" class="cache-actions">
            <v-outlined-button @click="cacheConfirming = false">{{ $t('cancel') }}</v-outlined-button>
            <v-filled-button class="danger" :disabled="!!busy" @click="clearCache">{{ $t('confirm') }}</v-filled-button>
          </div>
          <v-outlined-button v-else :disabled="!!busy || !size" :loading="busy === 'cache'" @click="cacheConfirming = true">{{ $t('basic_settings.clear_cache') }}</v-outlined-button>
        </div>
      </section>
    </template>
    <MediaExcludedDirs />
  </div>
</template>

<script setup lang="ts">
import { onActivated, onDeactivated, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import MediaExcludedDirs from './MediaExcludedDirs.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { pushModal } from '@/components/modal'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import emitter from '@/plugins/eventbus'
import { invoke } from '@/lib/api/native-invoke'
import { isLocalMode } from '@/lib/device/local-mode'
import { formatFileSize } from '@/lib/format'
import { open } from '@/lib/tauri-plugins'
import { showActionError } from '@/hooks/show-action-error'

const { t } = useI18n()
const size = ref<number>()
const busy = ref<'backup' | 'restore' | 'cache'>()
const restoreReady = ref(false)
const cacheConfirming = ref(false)
let activation = 0
let active = false
onActivated(() => { active = true; activation++; void loadSize() })
onDeactivated(deactivate)
onUnmounted(deactivate)

function deactivate() { active = false; activation++; cacheConfirming.value = false }
function canAct() { return active && isLocalMode() }

async function loadSize() {
  if (!canAct()) return
  const current = activation
  const request = bindGraphqlClient()
  try {
    const result = await request<{ appCacheSize: number }>('query { appCacheSize }')
    if (current !== activation) return
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    size.value = result.data?.appCacheSize
  } catch (error) {
    if (current === activation) showActionError(error)
  }
}

async function run(action: NonNullable<typeof busy.value>, work: () => Promise<void>) {
  if (!canAct() || busy.value) return
  busy.value = action
  try { await work() } catch (error) { if (canAct()) {
    if (typeof error === 'string') emitter.emit('toast', error)
    else showActionError(error)
  } }
  finally { busy.value = undefined }
}

function backup() {
  return run('backup', async () => {
    await invoke('native_export_app_backup', { name: `PlainApp-backup-${new Date().toISOString().slice(0, 10)}.zip` })
  })
}

function pickRestore() {
  return run('restore', async () => {
    const current = activation
    const path = await open({ filters: [{ name: 'ZIP', extensions: ['zip'] }] })
    if (typeof path !== 'string' || current !== activation || !canAct()) return
    await pushModal(ConfirmModal, {
      title: t('basic_settings.restore_title'),
      message: t('basic_settings.confirm_restore'),
      confirmLabel: t('basic_settings.restore'),
      onConfirm: () => {
        if (current !== activation) return
        void run('restore', async () => {
          const staged = await invoke<boolean>('native_stage_app_restore', { path })
          if (!staged) throw new Error('Restore was not staged')
          restoreReady.value = true
          if (current === activation && canAct()) {
            await pushModal(ConfirmModal, { title: t('basic_settings.restore_title'), message: t('basic_settings.restore_ready') })
          }
        })
      },
    })
  })
}

function clearCache() {
  if (!cacheConfirming.value) return
  cacheConfirming.value = false
  const current = activation
  return run('cache', async () => {
    const result = await bindGraphqlClient()<{ clearAppCache: boolean }>('mutation { clearAppCache }')
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    if (!result.data?.clearAppCache) throw new Error('Could not clear cache')
    if (current === activation) await loadSize()
  })
}
</script>

<style lang="scss">
.basic-settings {
  padding: 24px;
  p { margin: 4px 0 0; color: var(--md-sys-color-on-surface-variant); font-size: .875rem; }
  .settings-group + .settings-group { margin-top: 24px; }
  .card { padding: 0; background: var(--md-sys-color-surface-container-low); }
  .settings-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 16px; padding: 16px; }
  .settings-row > svg:first-child { color: var(--md-sys-color-primary); }
  .cache-actions { display: flex; gap: 8px; }
}
</style>
