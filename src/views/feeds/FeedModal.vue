<template>
  <v-modal @close="popModal">
    <template #headline>
      {{ $t('update_subscription') }}
    </template>
    <template #content>
      <div class="form-label">
        {{ data?.url }}
      </div>
      <div class="form-row">
        <v-text-field
          ref="inputRef"
          v-model="inputValue"
          class="form-control"
          :label="$t('name')"
          :error="!!valueError"
          :error-text="valueError ? $t(valueError) : ''"
          @keyup.enter="doAction"
        />
      </div>
      <div class="form-row">
        <label class="form-check-label">
          <v-checkbox touch-target="wrapper" :checked="fetchContent" @change="toggleFetchContent" />
          {{ $t('fetch_content_automatically') }}
        </label>
      </div>
    </template>
    <template #actions>
      <v-outlined-button value="cancel" @click="popModal">{{ $t('cancel') }}</v-outlined-button>
      <v-filled-button value="save" :loading="loading" @click="doAction">
        {{ $t('save') }}
      </v-filled-button>
    </template>
  </v-modal>
</template>
<script setup lang="ts">
import { debugLog } from '@/lib/log'
import { showActionError } from '@/hooks/show-action-error'
import { initMutation, updateFeedGQL } from '@/lib/api/mutation'
import type { IFeed } from '@/lib/interfaces'
import { nextTick, ref, type PropType } from 'vue'
import { popModal } from '@/components/modal'

const inputRef = ref<HTMLInputElement>()
const fetchContent = ref(false)
const inputValue = ref('')
const valueError = ref('')

function toggleFetchContent(e: Event) {
  fetchContent.value = (e.target as HTMLInputElement).checked
}
const props = defineProps({
  data: {
    type: Object as PropType<IFeed>,
    required: true,
  },
})

const { mutate, loading, onDone } = initMutation({
  document: updateFeedGQL,
}, showActionError)
inputValue.value = props.data?.name ?? ''
fetchContent.value = props.data?.fetchContent ?? false

// Focus management
;(async () => {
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
})()

function doAction() {
  if (!inputValue.value?.trim()) { valueError.value = 'valid.required'; return }
  valueError.value = ''
  mutate({ id: props.data?.id, name: inputValue.value, fetchContent: fetchContent.value })
}

onDone(() => {
  popModal()
})
</script>
