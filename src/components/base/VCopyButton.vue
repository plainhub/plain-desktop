<template>
  <component
    :is="filled ? VFilledButton : 'button'"
    type="button"
    :class="{ 'v-copy-button': !label, copied: result === true }"
    :aria-label="result === false ? $t('copy_failed') : label || $t('copy')"
    :aria-busy="pending"
    @click.stop="copy"
  >
    <i-material-symbols:check-rounded v-if="result" class="success-pop" />
    <span v-else-if="result === false && label" class="success-pop">{{ $t('copy_failed') }}</span>
    <i-material-symbols:close-rounded v-else-if="result === false" class="success-pop" />
    <template v-else-if="label">{{ label }}</template>
    <slot v-else name="icon">
      <i-lucide-copy />
    </slot>
  </component>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { copyTextToClipboard } from '@/lib/clipboard'
import VFilledButton from './VFilledButton.vue'

const props = defineProps<{
  text: string | (() => string | Promise<string | undefined>)
  label?: string
  filled?: boolean
}>()
const emit = defineEmits<{ finish: [] }>()
const result = ref<boolean>()
const pending = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined

async function copy() {
  if (pending.value || (props.label && result.value !== undefined)) return
  pending.value = true
  try {
    const text = typeof props.text === 'function' ? await props.text() : props.text
    if (text === undefined) return
    result.value = !!text && await copyTextToClipboard(text)
    clearTimeout(timer)
    timer = setTimeout(() => {
      result.value = undefined
      emit('finish')
    }, result.value && props.label ? 700 : 1500)
  } finally {
    pending.value = false
  }
}

onUnmounted(() => clearTimeout(timer))
</script>

<style scoped>
.v-copy-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  padding: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.v-copy-button.v-copy-button.copied {
  color: var(--md-sys-color-primary);
}
</style>
