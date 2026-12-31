<template>
  <div class="capture-toolbar" role="toolbar" :aria-label="messages.a11y.toolbar" @pointerdown.stop @dblclick.stop @contextmenu.stop.prevent>
    <div class="capture-toolbar__group" :aria-label="messages.a11y.annotationTools">
      <button
        v-for="tool in tools"
        :key="tool.id"
        type="button"
        class="capture-toolbar__button"
        :class="{ active: activeTool === tool.id }"
        :data-tool="tool.id"
        :aria-label="tool.label"
        :title="tool.label"
        :aria-pressed="activeTool === tool.id"
        :disabled="busy"
        @click="$emit('tool', tool.id)"
      >
        <svg v-if="tool.id === 'mosaic'" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <defs>
            <clipPath id="capture-mosaic-clip"><rect x="2" y="2" width="20" height="20" rx="3" /></clipPath>
          </defs>
          <g clip-path="url(#capture-mosaic-clip)">
            <rect v-for="(opacity, index) in mosaicPixels" :key="index" :x="2 + index % 4 * 5" :y="2 + Math.floor(index / 4) * 5" width="5" height="5" :fill-opacity="opacity" />
          </g>
        </svg>
        <component v-else :is="tool.icon" aria-hidden="true" />
      </button>
    </div>

    <span class="capture-toolbar__divider" aria-hidden="true" />

    <div class="capture-toolbar__group" :aria-label="messages.a11y.history">
      <button type="button" class="capture-toolbar__button" :aria-label="messages.actions.undo" :title="messages.actions.undo" :disabled="busy || !canUndo" @click="$emit('undo')"><i-lucide-undo-2 /></button>
      <button type="button" class="capture-toolbar__button" :aria-label="messages.actions.redo" :title="messages.actions.redo" :disabled="busy || !canRedo" @click="$emit('redo')"><i-lucide-redo-2 /></button>
    </div>

    <span v-if="activeTool && activeTool !== 'select'" class="capture-toolbar__divider" aria-hidden="true" />

    <div v-if="activeTool && activeTool !== 'select'" class="capture-toolbar__group capture-toolbar__colors" :aria-label="messages.a11y.colors">
      <button
        v-for="preset in colors"
        :key="preset"
        type="button"
        class="capture-toolbar__color"
        :class="{ active: color === preset }"
        :style="{ '--capture-color': preset }"
        :data-color="preset"
        :aria-label="colorLabel(preset)"
        :title="colorLabel(preset)"
        :aria-pressed="color === preset"
        :disabled="busy"
        @click="$emit('color', preset)"
      />
    </div>

    <div v-if="activeTool && activeTool !== 'select'" class="capture-toolbar__group" :aria-label="messages.a11y.strokeWidth">
      <button
        v-for="width in strokeWidths"
        :key="width"
        type="button"
        class="capture-toolbar__stroke"
        :class="{ active: strokeWidth === width }"
        :data-stroke-width="width"
        :aria-label="strokeWidthLabel(width)"
        :title="strokeWidthLabel(width)"
        :aria-pressed="strokeWidth === width"
        :disabled="busy"
        @click="$emit('stroke-width', width)"
      >
        <span :style="{ height: `${width}px` }" aria-hidden="true" />
      </button>
    </div>

    <span class="capture-toolbar__divider" aria-hidden="true" />

    <div class="capture-toolbar__group" :aria-label="messages.a11y.actions">
      <button type="button" class="capture-toolbar__button" data-action="save" :aria-label="messages.actions.save" :title="messages.actions.save" :disabled="busy" @click="$emit('action', 'save')">
        <i-lucide-download />
      </button>
      <button type="button" class="capture-toolbar__button" data-action="cancel" :aria-label="messages.actions.cancel" :title="messages.actions.cancel + ' (Esc)'" :disabled="busy" @click="$emit('cancel')">
        <i-lucide-x />
      </button>
      <button
        type="button"
        class="capture-toolbar__button capture-toolbar__confirm"
        data-action="confirm"
        :aria-label="messages.actions.confirm"
        :title="messages.actions.confirm + ' (Enter)'"
        :disabled="busy"
        @click="$emit('action', 'confirm')"
      >
        <i-lucide-check />
      </button>
    </div>
  </div>
</template>

<script lang="ts">
export type CaptureAnnotationTool = 'select' | 'rect' | 'ellipse' | 'arrow' | 'brush' | 'text' | 'mosaic'
export type CaptureExportAction = 'save' | 'copy' | 'confirm'
</script>

<script setup lang="ts">
import { computed, type Component } from 'vue'
import MousePointer2 from '~icons/lucide/mouse-pointer-2'
import Square from '~icons/lucide/square'
import Circle from '~icons/lucide/circle'
import Arrow from '~icons/lucide/move-up-right'
import Pencil from '~icons/lucide/pencil'
import Type from '~icons/lucide/type'
import { defaultCaptureMessages, formatCaptureMessage, type CaptureMessages } from './capture-localization'

interface Props {
  activeTool: CaptureAnnotationTool | null
  color: string
  strokeWidth: number
  canUndo: boolean
  canRedo: boolean
  busy: boolean
  messages?: CaptureMessages
}

const props = withDefaults(defineProps<Props>(), {
  messages: () => defaultCaptureMessages,
})

defineEmits<{
  tool: [tool: CaptureAnnotationTool]
  color: [color: string]
  'stroke-width': [width: number]
  undo: []
  redo: []
  action: [action: CaptureExportAction]
  cancel: []
}>()

const tools = computed<ReadonlyArray<{ id: CaptureAnnotationTool; label: string; icon: Component | null }>>(() => [
  { id: 'select', label: props.messages.tools.select, icon: MousePointer2 },
  { id: 'rect', label: props.messages.tools.rectangle, icon: Square },
  { id: 'ellipse', label: props.messages.tools.ellipse, icon: Circle },
  { id: 'arrow', label: props.messages.tools.arrow, icon: Arrow },
  { id: 'brush', label: props.messages.tools.pen, icon: Pencil },
  { id: 'text', label: props.messages.tools.text, icon: Type },
  { id: 'mosaic', label: props.messages.tools.mosaic, icon: null },
])

const mosaicPixels = [0.95, 0.48, 0.72, 0.28, 0.58, 0.93, 0.35, 0.62, 0.31, 0.64, 1, 0.52, 0.78, 0.38, 0.62, 0.9] as const
const colors = ['#ef4444', '#eab308', '#22c55e', '#3b82f6', '#000000'] as const
const strokeWidths = [2, 4, 8] as const

function colorLabel(color: string): string {
  return formatCaptureMessage(props.messages.a11y.color, { color })
}

function strokeWidthLabel(width: number): string {
  return formatCaptureMessage(props.messages.a11y.strokeWidthOption, { width })
}
</script>

<style scoped>
.capture-toolbar {
  display: flex;
  align-items: center;
  gap: 5px;
  min-height: 44px;
  padding: 5px;
  color: #f2f4f8;
  background: #21232a;
  border: 1px solid rgb(255 255 255 / 9%);
  border-radius: 11px;
  box-shadow: 0 5px 18px rgb(0 0 0 / 25%);
  user-select: none;
}

.capture-toolbar__group {
  display: flex;
  align-items: center;
  gap: 2px;
}

.capture-toolbar__button,
.capture-toolbar__stroke,
.capture-toolbar__color {
  display: grid;
  place-items: center;
  box-sizing: border-box;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 7px;
  cursor: pointer;
}

.capture-toolbar__button,
.capture-toolbar__stroke {
  width: 34px;
  height: 34px;
}

.capture-toolbar__stroke {
  width: 25px;
  height: 30px;
}

.capture-toolbar__button svg {
  width: 20px;
  height: 20px;
}

.capture-toolbar__button:hover:not(:disabled),
.capture-toolbar__button.active,
.capture-toolbar__stroke:hover:not(:disabled),
.capture-toolbar__stroke.active {
  background: #424650;
}

.capture-toolbar__button:focus-visible,
.capture-toolbar__stroke:focus-visible,
.capture-toolbar__color:focus-visible {
  outline: 2px solid #60a5fa;
  outline-offset: 1px;
}

.capture-toolbar__button:disabled,
.capture-toolbar__stroke:disabled,
.capture-toolbar__color:disabled {
  cursor: default;
  opacity: 0.38;
}

.capture-toolbar__divider {
  width: 1px;
  height: 22px;
  margin: 0 2px;
  background: rgb(255 255 255 / 11%);
}

.capture-toolbar__colors {
  padding: 0 2px;
}

.capture-toolbar__color {
  width: 22px;
  height: 22px;
  margin: 0 1px;
  background: var(--capture-color);
  border: 2px solid transparent;
  border-radius: 50%;
}

.capture-toolbar__color.active {
  border-color: #fff;
  box-shadow: 0 0 0 1px #111827;
}

.capture-toolbar__stroke span {
  display: block;
  width: 19px;
  max-height: 8px;
  background: currentcolor;
  border-radius: 999px;
}

.capture-toolbar__confirm {
  color: #153923;
  background: #82e3a8;
}

.capture-toolbar__confirm:hover:not(:disabled) {
  background: #a2eac0;
}

</style>
