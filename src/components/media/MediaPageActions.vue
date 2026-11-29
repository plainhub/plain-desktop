<template>
  <template v-if="placement === 'top'">
    <TransferDropdown
      v-if="upload && !state.filterTrash && (!compact || !state.checked)"
      mode="upload"
      :destination="upload.dir"
      :editable="upload.editable" :folders="upload.folders" :choose-directory="upload.chooseDirectory"
      @open="upload.editable && upload.load()" @select="upload.select"
      @first="upload.onUploadFiles" @second="upload.onUploadDir"
    />

    <v-dropdown v-if="!state.checked && !hideMoreMenu && !options?.show" v-model="moreMenu">
      <template #trigger>
        <v-icon-button v-tooltip="$t('sort')">
          <i-material-symbols:sort-rounded />
        </v-icon-button>
      </template>

      <div class="dropdown-item" @click.stop="handleOpenKeyboardShortcuts">
        {{ $t('keyboard_shortcuts') }}
      </div>

      <div
        v-for="item in sort.items"
        :key="item.value"
        class="dropdown-item"
        :class="{ 'selected': item.value === sort.sortBy }"
        @click.stop="handleSort(item.value)"
      >
        {{ $t(item.label) }}
      </div>
    </v-dropdown>



    <ViewToggleButtons
      v-if="view?.show && !compact && !view.hide"
      :card-view="safeCardView"
      @update:card-view="(value: boolean) => view?.onUpdateCardView(value)"
    />

    <ViewOptionsPanel
      v-if="!state.checked && options?.show"
      :show-group-by="options.showGroupBy"
      :group-by-items="options.groupByItems"
      :group-by="options.groupBy"
      :scroll-paging="options.scrollPaging"
      :sort-by="sort.sortBy"
      :sort-items="sort.items"
      :on-open-keyboard-shortcuts="openKeyboardShortcuts"
      @update:group-by="options.onUpdateGroupBy?.($event)"
      @update:scroll-paging="options.onUpdateScrollPaging($event)"
      @update:sort-by="sort.onSort($event)"
    />
  </template>

  <template v-else>
    <template v-if="state.filterTrash">
      <v-dropdown v-model="moreMenu">
        <template #trigger>
          <v-icon-button v-tooltip="$t('sort')">
            <i-material-symbols:sort-rounded />
          </v-icon-button>
        </template>

        <div class="dropdown-item" @click.stop="handleOpenKeyboardShortcuts">
          {{ $t('keyboard_shortcuts') }}
        </div>

        <div
          v-for="item in sort.items"
          :key="item.value"
          class="dropdown-item"
          :class="{ 'selected': item.value === sort.sortBy }"
          @click.stop="handleSort(item.value)"
        >
          {{ $t(item.label) }}
        </div>
      </v-dropdown>
    </template>

    <ViewToggleButtons
      v-else-if="view?.show && !view.hide"
      :card-view="safeCardView"
      @update:card-view="(value: boolean) => view?.onUpdateCardView(value)"
    />
  </template>
</template>

<script setup lang="ts">
import { useCompactLayout } from '@/hooks/panel-layout'
import { computed, ref } from 'vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import ViewToggleButtons from '@/components/ViewToggleButtons.vue'
import ViewOptionsPanel from '@/components/media/ViewOptionsPanel.vue'
import { openModal } from '@/components/modal'
import KeyboardShortcutsModal from '@/components/KeyboardShortcutsModal.vue'
import { mediaKeyboardShortcuts } from '@/lib/shortcuts/media'
import { useI18n } from 'vue-i18n'

type SortItem = { label: string; value: string }
type GroupByItem = { label: string; value: string }
type Placement = 'top' | 'secondary'
type ActionsState = { filterTrash: boolean; checked: boolean }
type SortConfig = { sortBy: string; items: SortItem[]; onSort: (value: string) => void }
import type { MediaUploadMenu } from '@/hooks/media-page-actions'
type ViewConfig = { show?: boolean; cardView?: boolean; hide?: boolean; onUpdateCardView: (value: boolean) => void }
type OptionsConfig = {
  show?: boolean
  showGroupBy?: boolean
  groupByItems?: GroupByItem[]
  groupBy?: string
  scrollPaging: boolean
  onUpdateGroupBy?: (value: string) => void
  onUpdateScrollPaging: (value: boolean) => void
}

const props = defineProps<{
  placement: Placement
  state: ActionsState
  sort: SortConfig
  upload?: MediaUploadMenu
  view?: ViewConfig
  options?: OptionsConfig
  hideMoreMenu?: boolean
}>()

const compact = useCompactLayout()
const { t } = useI18n()
const moreMenu = ref(false)
const safeCardView = computed(() => props.view?.cardView ?? false)

function openKeyboardShortcuts() {
  openModal(KeyboardShortcutsModal, { title: t('keyboard_shortcuts'), shortcuts: mediaKeyboardShortcuts })
}
function handleOpenKeyboardShortcuts() {
  openKeyboardShortcuts()
  moreMenu.value = false
}
function handleSort(value: string) {
  props.sort.onSort(value)
  moreMenu.value = false
}
</script>
