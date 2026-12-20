<template>
  <VModal width="min(540px, calc(100vw - 32px))" @close="emit('close')">
    <template #headline>{{ $t('hardware_sharing') }}</template>
    <template #content>
      <div class="guide">
        <p>{{ $t('hardware_guide_start') }}</p>
        <section v-for="kind in kinds" :key="kind">
          <h3>
            <svg viewBox="0 0 96 28" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.6">
              <rect x="1" y="4" width="26" height="17" rx="3" />
              <path d="M14 21v4m-6 0h12" />
              <rect x="77" y="1" width="16" height="26" rx="4" />
              <path d="M83 23h4" />
              <g :transform="kind === 'speaker' ? undefined : 'translate(104 0) scale(-1 1)'">
                <path d="M34 14h36m-5-5 5 5-5 5" opacity=".55" />
                <circle class="signal" cx="35" cy="14" r="2.6" fill="currentColor" stroke="none" />
              </g>
            </svg>
            {{ $t('hardware_' + kind) }}
          </h3>
          <template v-if="routing === 'settings'">
            <p v-if="kind === 'camera'">{{ $t('hardware_select_camera') }}</p>
            <I18nT v-else :keypath="kind === 'speaker' ? 'hardware_select_system_output' : 'hardware_select_system_input'" tag="p" scope="global">
              <template #settings>
                <a :href="soundSettingsUrl" @click.prevent="emit('settings')">{{ $t('hardware_sound_settings') }}</a>
              </template>
            </I18nT>
          </template>
          <p v-else-if="routing === 'sink'">{{ $t('hardware_linux_' + kind) }}</p>
          <p v-else-if="kind === 'microphone' && cable !== 'missing'">{{ $t(usesCable ? 'hardware_cable_record' : 'hardware_windows_microphone') }}</p>
          <p v-else-if="kind !== 'microphone'">{{ $t('hardware_windows_' + kind) }}</p>
          <aside v-if="kind === 'microphone' && routing === 'loopback' && cable !== 'ready'">
            <p v-if="!cable || cable === 'missing'">{{ $t('hardware_cable_setup') }}</p>
            <p v-else-if="cable === 'output'">{{ $t('hardware_cable_conflict') }}</p>
            <VOutlinedButton v-if="!cable || cable === 'missing'" :disabled="installing" @click="emit('install')">{{ $t('hardware_install_component') }}</VOutlinedButton>
            <VOutlinedButton v-if="fallback && (!cable || cable === 'missing')" @click="reveal">{{ $t('hardware_cable_show') }}</VOutlinedButton>
            <p v-if="failed" role="alert">{{ $t('hardware_installer_unavailable') }}</p>
          </aside>
        </section>
        <p v-if="routing === 'settings'" class="note">{{ $t('hardware_uninstall_help') }}</p>
      </div>
    </template>
    <template #actions>
      <VTextButton v-if="routing === 'loopback'" @click="emit('settings')">{{ $t('hardware_open_sound_settings') }}</VTextButton>
      <VTextButton @click="emit('close')">{{ $t('close') }}</VTextButton>
    </template>
  </VModal>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { Translation as I18nT } from 'vue-i18n'
import VModal from '@/components/base/VModal.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import VOutlinedButton from '@/components/base/VOutlinedButton.vue'
import { revealCablePackage, soundSettingsUrl, type InputStatus } from './hardware-sharing'

defineProps<{ routing: InputStatus['routing']; cable?: InputStatus['cable']; usesCable?: boolean; installing: boolean; fallback: boolean }>()
const emit = defineEmits<{ close: []; settings: []; install: [] }>()
const kinds = ['speaker', 'microphone', 'camera'] as const
const failed = ref(false)
async function reveal() {
  failed.value = false
  try {
    await revealCablePackage()
  } catch {
    failed.value = true
  }
}
</script>

<style scoped>
.guide {
  display: grid;
  gap: 16px;
  font-size: 0.9375rem;
  overflow-wrap: anywhere;
}
h3, p { margin: 0; }
.guide p { white-space: pre-line; }
h3 {
  display: flex;
  gap: 12px;
  align-items: center;
  color: var(--md-sys-color-on-surface);
  font-size: 1rem;
  font-weight: 500;
  margin-bottom: 6px;
}
svg { width: 86px; flex-shrink: 0; }
svg, a { color: var(--md-sys-color-primary); }
aside {
  display: grid;
  justify-items: start;
  gap: 8px;
  background: var(--md-sys-color-surface-container);
  padding: 16px;
  border-radius: 16px;
}
.note, aside { font-size: 0.875rem; }
@media (prefers-reduced-motion: no-preference) {
  .signal { animation: travel 1.5s ease-in-out 3; }
}
@keyframes travel {
  from { transform: translateX(0); }
  to { transform: translateX(32px); }
}
</style>
