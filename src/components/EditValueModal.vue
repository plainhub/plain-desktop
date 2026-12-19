<template>
  <v-modal :background-close="!loading" @close="cancel">
    <template #headline>
      {{ title }}
    </template>
    <template #content>
      <v-text-field ref="inputRef" v-model="name" :variant="borderless ? 'filled' : 'outlined'" autocapitalize="off" autocorrect="off" :spellcheck="false" :placeholder="placeholder" :error="!!errors.name" :error-text="errors.name ? $t(errors.name) : ''" @keyup.enter="doAction" />
      <p v-if="error" role="alert">{{ error }}</p>
    </template>
    <template #actions>
      <v-outlined-button value="cancel" :class="{ borderless }" :disabled="loading" @click="cancel">{{ $t('cancel') }}</v-outlined-button>
      <v-filled-button value="save" :loading="loading" @click="doAction">
        {{ $t('save') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>
<script setup lang="ts">
import { debugLog } from '@/lib/log'
import { onMounted, ref, reactive, type PropType, nextTick } from 'vue'
import { popModal } from './modal'

const inputRef = ref<HTMLInputElement>()

const props = defineProps({
  getVariables: {
    type: Function as PropType<(value: string) => Record<string, any>>,
    required: true,
  },
  title: { type: String, required: true },
  placeholder: { type: String, default: '' },
  value: { type: String, default: '' },
  allowEmpty: { type: Boolean, default: false },
  borderless: { type: Boolean, default: false },
  error: { type: String, default: '' },
  mutation: { type: Function, required: true },
  validate: { type: Function as PropType<(value: string) => string> },
  done: {
    type: Function as PropType<(value: string) => boolean | void>,
    default: () => {},
  },
})

const name = ref(props.value ?? '')
const errors = reactive({ name: '' })

const { mutate, loading, onDone } = props.mutation()

function cancel() {
  if (loading.value) return
  popModal()
}

onMounted(async () => {
  await nextTick()
  requestAnimationFrame(() => {
    setTimeout(() => {
      try {
        if (document.activeElement && document.activeElement !== document.body) {
          (document.activeElement as HTMLElement).blur()
        }
        inputRef.value?.focus()
      } catch (error) {
        debugLog('Focus blocked:', error)
      }
    }, 100)
  })
})

function doAction() {
  if (loading.value) return
  if (!props.allowEmpty && !name.value?.trim()) { errors.name = 'valid.required'; return }
  errors.name = props.validate?.(name.value) ?? ''
  if (errors.name) return
  if (name.value === props.value) { popModal(); return }
  mutate(props.getVariables(name.value))
}

onDone(() => {
  if (props.done(name.value) !== false) popModal()
})
</script>
<style scoped lang="scss">
:deep(.form-control) {
  width: 100%;
}
.v-outlined-button.borderless { border: 0; }
</style>
