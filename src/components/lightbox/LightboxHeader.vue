<template>
  <header
    v-if="current"
    class="toolbar"
    :class="{ 'toolbar--popup': popup, 'toolbar--compact': compact, 'toolbar--macos': macos }"
    :data-tauri-drag-region="isTauri"
  >
    <div v-if="current.name && !popup" class="source-name">
      <v-icon-button :aria-label="$t('back')" v-tooltip="$t('back')" class="close-btn" @click="$emit('close')">
        <i-material-symbols:arrow-back-rounded />
      </v-icon-button>
      <div class="name-block">
        <span v-if="subtitle" class="file-name">{{ current.name }}</span>
        <span class="media-label" :class="{ subtle: subtitle }">
          <span :class="{ 'file-name': !subtitle }">{{ subtitle || current.name }}</span>
          <span class="loading-slot" aria-hidden="true">
            <span v-if="loading" :key="position" class="loading-dots">
              <span v-for="dot in 3" :key="dot" />
            </span>
          </span>
          <span v-if="position && current.deviceName">{{ current.deviceName }}</span>
        </span>
        <span v-if="transcoded && isVideoSource(current)" class="codec-tip">
          {{ $t('video_transcode_tip') }}
          <a :href="hevcHelpUrl" target="_blank" rel="noopener" class="codec-tip-link">{{ $t('video_transcode_help') }}</a>
        </span>
      </div>
    </div>

    <div class="actions">
      <v-icon-button :aria-label="$t('open_in_window')" v-if="!popup && isTauri" v-tooltip="$t('open_in_window')" :disabled="readOnly && !current.imageOrigin" @click="$emit('open-in-window')">
        <i-material-symbols:open-in-new-rounded />
      </v-icon-button>
      <DownloadButton @download="$emit('download')" />
      <v-icon-button v-if="!popup && !isTauri && isVideoSource(current)" v-tooltip="$t('mini_player')" :aria-label="$t('mini_player')" @click="$emit('minimize')">
        <i-material-symbols:picture-in-picture-alt-rounded />
      </v-icon-button>
      <Teleport v-if="isImageSource(current)" defer to="#lightbox-tools" :disabled="!compact">
        <div class="image-actions">
          <v-icon-button v-for="action in imageActions" :key="action.event" v-tooltip="$t(action.label)" :aria-label="$t(action.label)" @click="emit(action.event)">
            <component :is="action.icon" />
          </v-icon-button>
        </div>
      </Teleport>
    </div>
    <v-icon-button v-tooltip="infoVisible ? $t('hide_info') : $t('show_info')" :aria-label="$t(infoVisible ? 'hide_info' : 'show_info')" class="info-btn" @click="$emit('toggle-info')">
      <i-lucide:info v-if="compact" />
      <i-lucide:panel-right-close v-else-if="infoVisible" />
      <i-lucide:panel-right-open v-else />
    </v-icon-button>
  </header>
</template>

<script setup lang="ts">
import { isImageSource, isVideoSource } from './source'
import { computed } from 'vue'
import Edit from '~icons/material-symbols/edit-rounded'
import ZoomIn from '~icons/material-symbols/zoom-in-rounded'
import ZoomOut from '~icons/material-symbols/zoom-out-rounded'
import Resize from '~icons/material-symbols/aspect-ratio-outline-rounded'
import RotateLeft from '~icons/material-symbols/rotate-left-rounded'
import RotateRight from '~icons/material-symbols/rotate-right-rounded'
import { isMacPlatform } from '@/lib/platform'
import { HEVC_HELP_URL as hevcHelpUrl } from '@/lib/video-codec'
import type { ISource } from './types'

const isTauri = __IS_TAURI__
const macos = isTauri && isMacPlatform()

const props = withDefaults(
  defineProps<{
    current: ISource | undefined
    popup?: boolean
    compact?: boolean
    position?: string
    loading?: boolean
    readOnly?: boolean
    transcoded?: boolean
    infoVisible?: boolean
  }>(),
  {
    infoVisible: false,
    position: '',
  },
)
const subtitle = computed(() => props.position || props.current?.deviceName)
const emit = defineEmits([
  'close', 'download', 'minimize', 'zoom-in', 'zoom-out', 'resize',
  'rotate-left', 'rotate-right', 'toggle-info', 'open-in-window', 'edit-image',
])
const imageActions = computed(() => ([
  { event: 'edit-image', label: 'edit_image', icon: Edit },
  { event: 'zoom-in', label: 'zoom_in', icon: ZoomIn },
  { event: 'zoom-out', label: 'zoom_out', icon: ZoomOut },
  { event: 'resize', label: 'resize', icon: Resize },
  { event: 'rotate-left', label: 'rotate_left', icon: RotateLeft },
  { event: 'rotate-right', label: 'rotate_right', icon: RotateRight },
] as const).filter(action => !props.readOnly || action.event !== 'edit-image'))
</script>

<style lang="scss" scoped>
.toolbar {
  display: flex;
  flex-direction: row;
  padding: 4px 16px;
  align-items: center;
  background: var(--md-sys-color-surface);
  z-index: 1;
  position: static;
  width: 100%;
  box-sizing: border-box;
  grid-area: toolbar;
  min-height: 48px;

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
      line-height: 1.25;
    }

    .subtle,
    .file-name {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .file-name {
      font-weight: 600;
    }

    .subtle {
      font-size: 12px;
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
    flex-shrink: 0;
  }

  &.toolbar--popup,
  &.toolbar--macos {
    padding-left: 80px; /* leave room for macOS traffic lights */
  }

  &.toolbar--popup {
    -webkit-app-region: drag;

    .actions {
      margin-left: auto;
    }
  }

  &.toolbar--compact {
    padding: 4px 8px;
    min-height: 52px;
  }

  &:has(.image-actions):not(.toolbar--popup) {
    .source-name {
      max-width: calc(50% - 112px);
    }

    .actions {
      flex: 1 0 auto;
    }
  }
}

.actions,
.image-actions {
  display: flex;
  align-items: center;
  gap: 4px;
}

.image-actions {
  justify-content: space-evenly;
  margin-inline-end: auto;

  .toolbar:not(.toolbar--popup) & {
    order: -1;
  }
}

.toolbar--compact :deep(.btn-icon),
#lightbox-tools .image-actions :deep(.btn-icon) {
  width: 44px;
  height: 44px;
  flex-basis: 44px;
}

.media-label {
  display: flex;
  align-items: center;

  > span:not(.loading-slot) {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.loading-slot {
  flex: 0 0 20px;
  margin-inline-start: 8px;

  + span { margin-inline-start: 4px; }
}

.loading-dots {
  display: flex;
  gap: 4px;
  opacity: 0;
  animation: showDiv 0s 500ms forwards;

  span {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background-color: currentColor;
    opacity: 0.6;

    @media (prefers-reduced-motion: no-preference) {
      animation: pulse-dot 600ms ease-in-out infinite;

      &:nth-child(2) { animation-delay: -400ms; }
      &:nth-child(3) { animation-delay: -200ms; }
    }
  }
}

@keyframes pulse-dot {
  0%, 100% { opacity: 0.9; }
  50% { opacity: 0.25; }
}
</style>
