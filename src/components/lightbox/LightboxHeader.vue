<template>
  <header
    v-if="current"
    class="toolbar"
    :class="{ 'toolbar--popup': popup, 'toolbar--compact': compact }"
    :data-tauri-drag-region="isTauri"
  >
    <div v-if="current.name && !popup" class="source-name">
      <v-icon-button v-if="!isTauri" v-tooltip="$t('back')" class="close-btn" @click="$emit('close')">
        <i-material-symbols:arrow-back-rounded />
      </v-icon-button>
      <div class="name-block">
        <span v-if="!isTauri" class="file-name">{{ current.name }}</span>
        <span v-if="current.deviceName" class="subtle">{{ current.deviceName }}</span>
        <span v-if="transcoded && isVideo(current.name)" class="codec-tip">
          {{ $t('video_transcode_tip') }}
          <a :href="hevcHelpUrl" target="_blank" rel="noopener" class="codec-tip-link">{{ $t('video_transcode_help') }}</a>
        </span>
      </div>
    </div>

    <div class="actions">
      <v-icon-button
        v-if="organizeCount > 0"
        v-tooltip="$t('undo_organize_tip', { count: organizeCount })"
        class="undo-btn"
        @click="$emit('undo-last')"
      >
        <i-material-symbols:undo-rounded />
      </v-icon-button>
      <template v-if="!popup && isTauri">
        <v-icon-button v-tooltip="$t('back')" class="close-btn" @click="$emit('close')">
          <i-material-symbols:arrow-back-rounded />
        </v-icon-button>
        <v-icon-button v-tooltip="$t('open_in_window')" :disabled="readOnly" @click="$emit('open-in-window')">
          <i-material-symbols:open-in-new-rounded />
        </v-icon-button>
      </template>
      <DownloadButton @download="$emit('download')" />
      <v-icon-button v-if="!popup && !isTauri && isVideo(current.name)" v-tooltip="$t('mini_player')" :aria-label="$t('mini_player')" @click="$emit('minimize')">
        <i-material-symbols:picture-in-picture-alt-rounded />
      </v-icon-button>
      <template v-if="!compact && isImage(current.name)">
        <v-icon-button v-for="action in imageActions" :key="action.event" v-tooltip="$t(action.label)" @click="runAction(action.event)">
          <component :is="action.icon" />
        </v-icon-button>
      </template>
    </div>

    <v-dropdown v-if="compact" v-model="menuOpen">
      <template #trigger>
        <v-icon-button :aria-label="$t('actions')" :aria-expanded="menuOpen">
          <i-material-symbols:more-horiz />
        </v-icon-button>
      </template>
      <button v-for="action in imageActions" :key="action.event" type="button" class="dropdown-item lightbox-menu-item" @click="runAction(action.event)">
        <component :is="action.icon" class="dropdown-item-icon" />
        {{ $t(action.label) }}
      </button>
      <button type="button" class="dropdown-item lightbox-menu-item" @click="runAction('toggle-info')">
        <i-lucide:info class="dropdown-item-icon" />
        {{ $t(infoVisible ? 'hide_info' : 'show_info') }}
      </button>
    </v-dropdown>
    <v-icon-button v-else v-tooltip="infoVisible ? $t('hide_info') : $t('show_info')" class="info-btn" @click="$emit('toggle-info')">
      <i-lucide:panel-right-close v-if="infoVisible" />
      <i-lucide:panel-right-open v-else />
    </v-icon-button>
  </header>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import VDropdown from '@/components/base/VDropdown.vue'
import Edit from '~icons/material-symbols/edit-rounded'
import ZoomIn from '~icons/material-symbols/zoom-in-rounded'
import ZoomOut from '~icons/material-symbols/zoom-out-rounded'
import Resize from '~icons/material-symbols/aspect-ratio-outline-rounded'
import RotateLeft from '~icons/material-symbols/rotate-left-rounded'
import RotateRight from '~icons/material-symbols/rotate-right-rounded'
import { isImage, isVideo } from '@/lib/file'
import { HEVC_HELP_URL as hevcHelpUrl } from '@/lib/video-codec'
import type { ISource } from './types'

const isTauri = __IS_TAURI__

const props = withDefaults(
  defineProps<{
    current: ISource | undefined
    popup?: boolean
    compact?: boolean
    readOnly?: boolean
    transcoded?: boolean
    organizeCount?: number
    infoVisible?: boolean
  }>(),
  {
    organizeCount: 0,
    infoVisible: false,
  },
)
const emit = defineEmits([
  'close', 'download', 'minimize', 'zoom-in', 'zoom-out', 'resize',
  'rotate-left', 'rotate-right', 'toggle-info', 'open-in-window', 'edit-image', 'undo-last',
])
const menuOpen = ref(false)
watch(() => [props.current, props.compact], () => { menuOpen.value = false })

const imageActions = computed(() => ([
  { event: 'edit-image', label: 'edit_image', icon: Edit },
  { event: 'zoom-in', label: 'zoom_in', icon: ZoomIn },
  { event: 'zoom-out', label: 'zoom_out', icon: ZoomOut },
  { event: 'resize', label: 'resize', icon: Resize },
  { event: 'rotate-left', label: 'rotate_left', icon: RotateLeft },
  { event: 'rotate-right', label: 'rotate_right', icon: RotateRight },
] as const).filter(action => !props.readOnly || action.event !== 'edit-image'))
type ImageAction = (typeof imageActions.value)[number]['event']
function runAction(event: ImageAction | 'toggle-info') {
  menuOpen.value = false
  emit(event)
}
</script>

<style lang="scss" scoped>
.toolbar {
  display: flex;
  flex-direction: row;
  padding: 8px 12px;
  align-items: center;
  background: var(--md-sys-color-surface);
  z-index: 1;
  position: static;
  width: 100%;
  box-sizing: border-box;
  grid-area: toolbar;
  min-height: 56px;

  .source-name {
    flex: 1;
    display: flex;
    align-items: center;
    min-width: 0; /* Allow text truncation */
    margin-right: 8px;

    .close-btn {
      margin-right: 8px;
      flex-shrink: 0;
    }

    .name-block {
      min-width: 0;
      display: flex;
      flex-direction: column;
      gap: 2px;
    }

    .file-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 14px;
    }

    .codec-tip {
      font-size: 12px;
      line-height: 1.35;
      color: var(--md-sys-color-on-surface-variant);
      overflow: hidden;
      display: -webkit-box;
      -webkit-line-clamp: 2;
      -webkit-box-orient: vertical;
    }

    .codec-tip-link {
      color: var(--md-sys-color-primary);
      text-decoration: none;
      white-space: nowrap;

      &:hover {
        text-decoration: underline;
      }
    }
  }

  .actions {
    display: flex;
    align-items: center;
    flex-shrink: 0;
    flex-wrap: wrap;
    gap: 4px;
  }

  &.toolbar--popup {
    padding-left: 80px; /* leave room for macOS traffic lights */
    -webkit-app-region: drag;

    .actions {
      margin-left: auto;
    }
  }

  &.toolbar--compact {
    padding: 4px 8px;

    :deep(.btn-icon) {
      width: 44px;
      height: 44px;
    }
  }

  @media (max-width: 480px) {
    &:not(.toolbar--compact) {
      display: grid;
      grid-template-columns: 1fr auto;
      grid-template-rows: auto auto;
      grid-template-areas:
        "source-name info-btn"
        "actions actions";
      gap: 8px;
      align-items: center;

      .source-name {
        grid-area: source-name;
        margin-right: 0;
      }

      .actions {
        grid-area: actions;
        justify-self: center;
      }

      .info-btn {
        grid-area: info-btn;
        justify-self: end;
      }
    }
  }
}
/* Use normal buttons in the shared dropdown without native button chrome. */
.lightbox-menu-item {
  width: 100%;
  min-height: 44px;
  border: 0;
  background: transparent;
  color: inherit;
}
</style>
