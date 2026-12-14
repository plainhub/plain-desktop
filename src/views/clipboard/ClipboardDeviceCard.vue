<template>
  <PeerGroupShell
    :name="deviceName"
    :device-type="peer?.deviceType ?? DeviceType.COMPUTER"
    :online="online"
    :count="total"
    :clearable="status === 'ready' && total > 0 && !clearing"
    clear-after-count
    @clear="confirmClearHistory"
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
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import VChipSelect from '@/components/base/VChipSelect.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import PeerGroupShell from '@/components/PeerGroupShell.vue'
import ConfirmModal from '@/components/ConfirmModal.vue'
import { pushModal } from '@/components/modal'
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

function confirmClearHistory() {
  return pushModal(ConfirmModal, {
    title: t('clear_list'),
    message: t('clipboard_confirm_clear', { name: deviceName.value }),
    confirmLabel: t('clear_list'),
    onConfirm: () => { void clearDeviceHistory() },
  })
}

async function clearDeviceHistory() {
  if (clearing.value || status.value !== 'ready' || !total.value) return
  clearing.value = true
  try { await clearHistory() } catch { toast(t('FAILED'), 'error') }
  finally { clearing.value = false }
}

async function removeItem(item: IClipboardItem) {
  try { await deleteItem(item) } catch { toast(t('FAILED'), 'error') }
}
</script>
