<template>
  <template v-if="placement === 'top'">
    <TransferDropdown
      v-if="upload && !filterTrash && (!compact || !checked)"
      mode="upload"
      :destination="upload.dir"
      :editable="upload.editable" :folders="upload.folders" :choose-directory="upload.chooseDirectory"
      @open="upload.editable && upload.load()" @select="upload.select"
      @first="upload.onUploadFiles" @second="upload.onUploadDir"
    />

    <ViewToggleButtons
      v-if="cardView !== undefined && !compact && groupBy !== 'TAKEN_AT'"
      v-model:card-view="cardView"
    />
    <ViewOptionsPanel
      v-if="!checked && !hideMoreMenu"
      v-model:group-by="groupBy"
      v-model:scroll-paging="scrollPaging"
      :show-group-by="!!groupByItems"
      :group-by-items="groupByItems"
      :sort-by="sortBy"
      :sort-items="sortItems"
      :on-open-keyboard-shortcuts="openKeyboardShortcuts"
      @update:sort-by="emit('sort', $event)"
    />
  </template>

  <template v-else>
    <template v-if="filterTrash">
      <v-dropdown v-model="moreMenu">
        <template #trigger>
          <v-icon-button :aria-label="$t('sort')" v-tooltip="$t('sort')">
            <i-material-symbols:sort-rounded />
          </v-icon-button>
        </template>

        <button type="button" class="dropdown-item" @click.stop="handleOpenKeyboardShortcuts">
          {{ $t('keyboard_shortcuts') }}
        </button>

        <button
          v-for="item in sortItems"
          :key="item.value"
          type="button"
          class="dropdown-item"
          :class="{ 'selected': item.value === sortBy }" :aria-pressed="item.value === sortBy"
          @click.stop="handleSort(item.value)"
        >
          {{ $t(item.label) }}
        </button>
      </v-dropdown>
    </template>

    <ViewToggleButtons
      v-else-if="cardView !== undefined && groupBy !== 'TAKEN_AT'"
      v-model:card-view="cardView"
    />
  </template>
</template>

<script setup lang="ts">
import { useCompactLayout } from '@/hooks/panel-layout'
import { ref, type Ref } from 'vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import ViewToggleButtons from '@/components/ViewToggleButtons.vue'
import ViewOptionsPanel from '@/components/media/ViewOptionsPanel.vue'
import { openModal } from '@/components/modal'
import KeyboardShortcutsModal from '@/components/KeyboardShortcutsModal.vue'
import { mediaKeyboardShortcuts } from '@/lib/shortcuts/media'
import { useI18n } from 'vue-i18n'
import type { MediaSettings } from '@/hooks/media-list'
import type { useMediaPageUpload } from '@/hooks/media-page-upload'

type Option = { label: string; value: string }
interface ActionSettings extends MediaSettings {
  sortItems: Option[]
  cardView?: Ref<boolean>
  groupByItems?: Option[]
}

const props = defineProps<{
  placement: 'top' | 'secondary'
  settings: ActionSettings
  filterTrash: boolean
  checked: boolean
  upload?: ReturnType<typeof useMediaPageUpload>['uploadMenu']['value']
  hideMoreMenu?: boolean
}>()
const emit = defineEmits<{ sort: [value: string] }>()
const { sortBy, sortItems, cardView, groupBy, groupByItems, scrollPaging } = props.settings
const compact = useCompactLayout()
const { t } = useI18n()
const moreMenu = ref(false)

function openKeyboardShortcuts() {
  openModal(KeyboardShortcutsModal, { title: t('keyboard_shortcuts'), shortcuts: mediaKeyboardShortcuts })
}
function handleOpenKeyboardShortcuts() {
  openKeyboardShortcuts()
  moreMenu.value = false
}
function handleSort(value: string) {
  emit('sort', value)
  moreMenu.value = false
}
</script>
