<template>
  <div class="card layout-panel note-edit-page">
    <div class="top-app-bar">
      <v-icon-button :aria-label="$t('back')" v-tooltip="$t('back')" @click.prevent="backToList">
        <i-material-symbols:arrow-back-rounded />
      </v-icon-button>
      <div class="title">
        <template v-if="id">
          <TagRelationsDropdown :type="dataType" :tags="tags ?? []" :item="{ key: note?.id ?? '' }" :selected="note?.tags ?? []" />
          <v-icon-button v-tooltip="$t('print')" :aria-label="$t('print')" @click.prevent="print">
            <i-material-symbols:print-outline-rounded />
          </v-icon-button>
          <RawDataPopup v-if="updatedAtLabel" :data="note" :summary="updatedAtLabel" align-left>
            <v-icon-button v-tooltip="updatedAtLabel" :aria-label="updatedAtLabel">
              <i-lucide-clock />
            </v-icon-button>
          </RawDataPopup>
        </template>
        <input v-model="title" class="title-input" :placeholder="$t('title')" maxlength="250" style="display: none;" />
        <span v-show="notSaved" class="state-point">*</span>
        <item-tags :tags="note?.tags" :type="dataType" :only-links="true" />
      </div>
      <div class="actions">
        <v-dropdown v-if="viewMode !== 'preview'" v-model="showHelp">
          <template #trigger>
            <v-icon-button
              :aria-label="$t('note_slash_help.label')"
              :aria-expanded="showHelp"
              @keydown.esc.stop="showHelp = false"
            >
              <i-material-symbols:help-outline-rounded />
            </v-icon-button>
          </template>
          <div class="note-slash-help">
            <div>{{ $t('note_slash_help.insert') }}</div>
            <div>{{ $t('note_slash_help.filter') }}</div>
          </div>
        </v-dropdown>
        <note-mode-toggle :mode="viewMode" @update:mode="setViewMode" />
      </div>
    </div>
    <div ref="container" class="note-edit-container" :class="viewMode">
      <markdown-editor
        v-show="viewMode !== 'preview'"
        ref="editorRef"
        v-model="content"
        :placeholder="$t('write_markdown')"
        :source="viewMode === 'source'"
        :autofocus="route.params.id === 'create'"
        @paste-media="onPasteMedia"
      />
      <div v-if="uploadingMedia && viewMode !== 'preview'" class="upload-indicator">
        <v-circular-progress indeterminate class="sm" /> {{ $t('uploading') }}
      </div>
      <div v-show="viewMode === 'preview'" class="preview-pane">
        <MarkdownContent class="md-document" :html="viewMode === 'preview' ? markdown : ''" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import MarkdownContent from '@/components/MarkdownContent.vue'
import { ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useNoteEdit } from '@/hooks/note-edit'
import type MarkdownEditorVue from '@/components/MarkdownEditor.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import NoteModeToggle from '@/views/notes/NoteModeToggle.vue'

const route = useRoute()
const editorRef = ref<InstanceType<typeof MarkdownEditorVue>>()

const {
  id, note, title, content, markdown, notSaved, dataType, tags, viewMode, uploadingMedia,
  backToList, updatedAtLabel, print, handlePasteMedia, setViewMode,
} = useNoteEdit()

const container = ref<HTMLElement>()
const showHelp = ref(false)
watch(viewMode, () => {
  showHelp.value = false
  container.value?.querySelectorAll?.('video').forEach(video => video.pause())
})

async function onPasteMedia(files: File[]) {
  const paths = await handlePasteMedia(files)
  if (paths.length) editorRef.value?.insertText('\n' + paths.join('\n\n') + '\n')
}
</script>

<style lang="scss" scoped>
.title-input {
  flex: 1;
  border: none;
  outline: none;
  font-size: 1rem;
  font-weight: 500;
  background: transparent;
  color: var(--md-sys-color-on-surface);
  padding: 4px 8px;
  border-radius: 4px;
  min-width: 200px;
  &:focus {
    background: var(--md-sys-color-surface-variant);
  }
  &::placeholder {
    color: var(--md-sys-color-on-surface-variant);
    opacity: 0.6;
  }
}
.state-point {
  color: red;
}
.note-edit-page {
  --md-editor-padding: 16px;
  gap: 8px;
  height: 100%;
  padding: 0;
  overflow: hidden;
}
.actions {
  display: flex;
  align-items: center;
}
.note-slash-help {
  display: grid;
  gap: 8px;
  max-inline-size: min(320px, calc(100vw - 64px));
  padding: 16px;
}
.note-edit-page .top-app-bar {
  flex-wrap: nowrap;
  padding-inline: var(--md-editor-padding) !important;

  .title {
    min-width: 0;
    overflow-x: auto;
  }
  .actions {
    flex-shrink: 0;
  }
}
.note-edit-container {
  flex: 1;
  min-height: 0;
  position: relative;
  overflow: hidden;
}
.preview-pane {
  height: 100%;
  overflow-y: auto;
  :deep(.md-document) {
    padding-inline: var(--md-editor-padding);
  }
}
.upload-indicator {
  position: absolute;
  bottom: 8px;
  left: 12px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 0.8rem;
  color: var(--md-sys-color-on-surface-variant);
  background: var(--md-sys-color-surface-variant);
  padding: 4px 10px;
  border-radius: 6px;
}
@container panel (max-width: 960px) {
  .note-edit-page {
    --md-editor-padding: 8px;
  }
}
</style>
