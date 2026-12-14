<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button v-tooltip="$t('close')" class="btn-icon" @click.prevent="store.quick = ''">
        <i-material-symbols:arrow-back-rounded />
      </button>
      <div class="title">
        {{ $t('header_actions.clipboard') }}
        <v-switch
          :checked="clipboardEnabled === true"
          :disabled="savingMaster || clipboardEnabled === undefined"
          :label="$t('header_actions.clipboard')"
          defer-change
          @change="setMaster"
        />
        <v-dropdown v-model="showHelp">
          <template #trigger>
            <v-icon-button
              class="sm"
              :aria-label="$t('clipboard_help.label')"
              :aria-expanded="showHelp"
              @keydown.esc.stop="showHelp = false"
            >
              <i-material-symbols:help-outline-rounded />
            </v-icon-button>
          </template>
          <div class="clipboard-help">
            <div>{{ $t('clipboard_help.on') }}</div>
            <div>{{ $t('clipboard_help.off') }}</div>
          </div>
        </v-dropdown>
      </div>
    </div>
    <div class="quick-content-body peer-groups">
      <ClipboardDeviceCard />
      <ClipboardDeviceCard v-for="peer in clipboardPeers" :key="peer.id" :peer="peer" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import toast from '@/components/toaster'
import { clipboardPeers } from '@/lib/peer/local-clipboard-data'
import { useMainStore } from '@/stores/main'
import ClipboardDeviceCard from './ClipboardDeviceCard.vue'
import { useClipboardMasterSwitch } from './master-switch'

const store = useMainStore()
const showHelp = ref(false)
const { t } = useI18n()
const { enabled: clipboardEnabled, saving: savingMaster, setEnabled } = useClipboardMasterSwitch(() => store.quick === 'clipboard')

async function setMaster(checked: boolean) {
  try { await setEnabled(checked) } catch { toast(t('FAILED'), 'error') }
}
</script>

<style scoped lang="scss">
.clipboard-help {
  display: grid;
  gap: 8px;
  max-inline-size: min(320px, calc(100vw - 64px));
  padding: 16px;
}
</style>
