<template>
  <v-modal :modal-id="modalId" width="min(464px, 92vw)" :background-close="!busy" :escape-close="!busy" @close="close">
    <template #headline>
      <div ref="heading" class="usb-heading" tabindex="-1" role="heading" aria-level="2">
        <DeviceTransportIcon class="usb-symbol" aria-hidden="true" />
        <span>{{ $t('usb_prompt.title', { device: phone.name }) }}</span>
      </div>
    </template>
    <template #content>
      <p class="message">{{ $t('usb_prompt.body') }}</p>
    </template>
    <template #actions>
      <v-text-button :disabled="busy" @click="close">{{ $t('usb_prompt.later') }}</v-text-button>
      <v-filled-button :loading="busy" @click="confirm">{{ $t('usb_prompt.confirm') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { onMounted, ref, watch } from 'vue'
import { closeById, modalQueue } from '@/components/modal'
import { connectUsbPhone, usbPhones, type UsbPhone } from '@/lib/device/usb-phones'
import emitter from '@/plugins/eventbus'
import DeviceTransportIcon from './DeviceTransportIcon.vue'

const props = defineProps<{ modalId: string; phone: UsbPhone }>()
const id = Number(props.modalId.replace(/\D/g, ''))
const heading = ref<HTMLElement>()
const busy = ref(false)
let closing = false

function close() {
  if (closing || busy.value || !modalQueue.value.some(modal => modal.id === id)) return
  closing = true
  void closeById(id)
}

defineExpose({ onEscape: close })
onMounted(() => heading.value?.focus())
watch(usbPhones, phones => {
  if (!phones.some(phone => phone.id === props.phone.id)) close()
}, { immediate: true })

async function confirm() {
  if (busy.value || closing) return
  busy.value = true
  try {
    await connectUsbPhone(props.phone)
  } catch {
    emitter.emit('toast', 'usb_prompt.failed')
  } finally {
    busy.value = false
    close()
  }
}
</script>

<style scoped>
.usb-heading {
  display: flex;
  align-items: flex-start;
  gap: 0.5em;
  overflow-wrap: anywhere;
  outline: none;
}
.usb-symbol {
  flex: none;
  width: 1em;
  height: 1em;
  margin-block-start: 0.3em;
  color: var(--md-sys-color-primary);
}
.message {
  margin: 0;
  color: var(--md-sys-color-on-surface-variant);
}
</style>
