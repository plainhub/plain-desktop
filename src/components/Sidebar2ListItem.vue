<template>
  <a :aria-labelledby="checkboxTitleId" class="item-link" :href="href" @click.stop.prevent="$emit('item-click', $event)">
    <article
      class="sidebar2-item selectable-card"
      :class="{ selected, selecting, 'read-only': !selectable }"
      @mouseenter.stop="$emit('mouse-over', $event)"
    >
      <div class="title">
        <v-checkbox :labelled-by="checkboxTitleId" v-if="selectable" class="checkbox" touch-target="wrapper" :checked="checkboxChecked" @click.stop="$emit('toggle-select', $event)" />
        <div :id="checkboxTitleId" class="text"><slot name="title" /></div>
      </div>
      <div class="subtitle">
        <span v-if="selectable" class="number"><field-id :id="index + 1" :raw="item" /></span>
        <div class="info">
          <slot name="info" />
        </div>
      </div>
      <slot name="end" />
    </article>
  </a>
</template>

<script setup lang="ts">
import { useId } from 'vue'
import type { IData } from '@/lib/interfaces'

const checkboxTitleId = useId()

interface Props {
  item: IData
  index: number
  href: string
  selected?: boolean
  selecting?: boolean
  checkboxChecked?: boolean
  selectable?: boolean
}

withDefaults(defineProps<Props>(), { selectable: true })

defineEmits<{
  'item-click': [event: MouseEvent]
  'mouse-over': [event: MouseEvent]
  'toggle-select': [event: MouseEvent]
}>()
</script>

<style scoped lang="scss">
.sidebar2-item.read-only {
  padding-inline: 12px;

  .subtitle {
    margin-inline-start: 0;
  }
}
</style>
