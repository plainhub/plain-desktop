<template>
  <PeerGroupShell
    :name="deviceName"
    :device-type="peer?.deviceType ?? DeviceType.COMPUTER"
    :online="online"
    :count="total"
    :clearable="canClear"
    clear-after-count
    @clear="confirming = !confirming"
  >
    <template v-if="peer" #actions>
      <VChipSelect
        :model-value="direction"
        :options="directionOptions"
        :aria-label="`${$t('clipboard_sync_direction')}: ${directionLabel}`"
        :disabled="savingDirection"
        @update:model-value="pickDirection"
      >
        <template #heading>
          <div class="section-title">{{ $t('clipboard_sync_direction') }}</div>
        </template>
        <template #option-label="{ option }">
          <span v-if="option.value !== 'OFF' && localName && peer.name" dir="ltr">
            <bdi>{{ option.value === 'RECEIVE' ? peer.name : localName }}</bdi>
            {{ option.value === 'BOTH' ? '↔' : '→' }}
            <bdi>{{ option.value === 'RECEIVE' ? localName : peer.name }}</bdi>
          </span>
          <template v-else>{{ option.label }}</template>
        </template>
      </VChipSelect>
    </template>
    <template v-if="confirming && canClear" #after-header>
      <div class="clipboard-clear-confirm" @keydown.esc.stop="confirming = false">
        <span>{{ $t('clipboard_confirm_clear', { name: deviceName }) }}</span>
        <div class="clipboard-clear-actions">
          <v-text-button @click="confirming = false">{{ $t('cancel') }}</v-text-button>
          <v-filled-button class="danger" @click="clearDeviceHistory">{{ $t('clear_list') }}</v-filled-button>
        </div>
      </div>
    </template>
    <ClipboardHistory v-if="items.length" :items="items" @delete="removeItem" />
    <NoDataPlaceholder
      v-else
      :loading="status === 'loading'"
      :online="online"
      :placeholder-key="status === 'disabled' ? 'clipboard_disabled_on_device' : status === 'error' ? 'FAILED' : ''"
    />
    <v-pagination v-if="total > limit" :page="page" :go="gotoPage" :total="total" :limit="limit" />
  </PeerGroupShell>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import VChipSelect from '@/components/base/VChipSelect.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import PeerGroupShell from '@/components/PeerGroupShell.vue'
import toast from '@/components/toaster'
import type { LoginPeer } from '@/lib/device/login-peers'
import type { IClipboardItem } from '@/lib/interfaces'
import { clipboardDirectionLabels, isClipboardDirection, peerClipboardDirection, setPeerClipboardDirection } from '@/lib/peer/local-clipboard-data'
import { DeviceType } from '@/lib/status'
import { useTempStore } from '@/stores/temp'
import ClipboardHistory from './ClipboardHistory.vue'
import { useLocalClipboard } from './local-clipboard'

const props = defineProps<{ peer?: LoginPeer }>()
const { t } = useI18n()
const tempStore = useTempStore()
const localName = computed(() => tempStore.app.deviceName)
const deviceName = computed(() => props.peer?.name ?? localName.value)
const peerId = props.peer?.id ?? ''
const { items, status, total, limit, page, gotoPage, deleteItem, clearHistory } = useLocalClipboard(peerId)
const online = computed(() => status.value === 'loading' ? props.peer?.online !== false : status.value !== 'offline')
const directionOptions = computed(() => Object.entries(clipboardDirectionLabels).map(([value, key]) => ({ value, label: t(key) })))
const direction = computed(() => peerClipboardDirection(peerId))
const directionLabel = computed(() => t(clipboardDirectionLabels[direction.value]))
const savingDirection = ref(false)
const clearing = ref(false)
const confirming = ref(false)
const canClear = computed(() => status.value === 'ready' && total.value > 0 && !clearing.value)

watch(canClear, value => { if (!value) confirming.value = false })

async function pickDirection(value: string | number) {
  if (!peerId || !isClipboardDirection(value) || value === direction.value || savingDirection.value) return
  savingDirection.value = true
  try {
    await setPeerClipboardDirection(peerId, value)
  } catch {
    toast(t('clipboard_direction_save_failed'), 'error')
  } finally {
    savingDirection.value = false
  }
}

async function clearDeviceHistory() {
  if (!canClear.value || !confirming.value) return
  confirming.value = false
  clearing.value = true
  try { await clearHistory() } catch { toast(t('FAILED'), 'error') }
  finally { clearing.value = false }
}

async function removeItem(item: IClipboardItem) {
  try { await deleteItem(item) } catch { toast(t('FAILED'), 'error') }
}
</script>

<style scoped lang="scss">
.clipboard-clear-confirm,
.clipboard-clear-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.clipboard-clear-confirm {
  justify-content: space-between;
  padding: 0 8px 8px;
  overflow-wrap: anywhere;
}
</style>
