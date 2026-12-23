<template>
  <v-icon-button v-tooltip="$t('save_to_notes')" :aria-label="$t('save_to_notes')" :loading="loading" @click.prevent="save">
    <i-material-symbols:check-rounded v-if="saved" class="success-pop" />
    <i-material-symbols:add-notes-outline-rounded v-else />
  </v-icon-button>
</template>

<script setup lang="ts">
import { onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { initMutation, saveFeedEntriesToNotesGQL } from '@/lib/api/mutation'
import { showActionError } from '@/hooks/show-action-error'
import toast from '@/components/toaster'

const props = defineProps<{ query: string | undefined }>()
const { t } = useI18n()
const saved = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
const { mutate, loading, onDone } = initMutation({ document: saveFeedEntriesToNotesGQL }, showActionError)

const completion = onDone(() => {
  saved.value = true
  timer = setTimeout(() => { saved.value = false }, 1500)
})

function save() {
  if (props.query === undefined) {
    toast(t('select_first'), 'error')
    return
  }
  clearTimeout(timer)
  saved.value = false
  void mutate({ query: props.query })
}

onUnmounted(() => {
  completion.off()
  clearTimeout(timer)
})
</script>
