<template>
  <section class="settings-group">
    <h3 class="section-title">{{ $t('media_exclusions.title') }}</h3>
    <div class="card">
      <div class="settings-row directory-header">
        <div>
          <p>{{ $t('media_exclusions.hint') }}</p>
          <p v-if="!ready && !error">{{ $t('loading') }}</p>
          <p v-if="ready && !directories.length">{{ $t('media_exclusions.empty') }}</p>
          <p v-if="error" role="alert">{{ error }}</p>
        </div>
        <v-outlined-button v-if="ready" :disabled="saving" @click="add">{{ $t('file_index.add_directory') }}</v-outlined-button>
        <v-text-button v-else-if="error" @click="load">{{ $t('retry') }}</v-text-button>
      </div>
      <template v-if="ready">
        <div v-for="path in directories" :key="path" class="settings-row">
          <i-lucide:folder />
          <div><strong>{{ getFileName(path) || path }}</strong><p>{{ path }}</p></div>
          <v-text-button :disabled="saving" @click="save(directories.filter((item) => item !== path))">{{ $t('remove') }}</v-text-button>
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { promptModal } from '@/components/modal'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { getFileName } from '@/lib/file-path'
import * as prefs from '@/lib/prefs/core'

const directories = computed(() => prefs.get<string[]>('media_excluded_dirs', []))
const ready = ref(false)
const saving = ref(false)
const error = ref('')

onMounted(load)

async function load() {
  error.value = ''
  try {
    await prefs.preload()
    ready.value = true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  }
}

async function save(paths: string[]) {
  saving.value = true
  error.value = ''
  try {
    await prefs.set('media_excluded_dirs', paths)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause)
  } finally {
    saving.value = false
  }
}

async function add() {
  const path = await promptModal<string | undefined>(DirectoryPickerModal, {})
  if (typeof path === 'string' && path && !directories.value.includes(path)) {
    await save([...directories.value, path])
  }
}
</script>

<style scoped>
.settings-row.directory-header { grid-template-columns: minmax(0, 1fr) auto; }
p[role="alert"] { color: var(--md-sys-color-error); }
</style>
