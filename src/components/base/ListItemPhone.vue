<template>
  <section
    class="list-item-phone selectable-card"
    :class="{ selected: isSelected, selecting: isSelecting }"
    @click.stop="$emit('click', $event)"
    @mouseover="$emit('mouseover', $event)"
  >
    <div class="phone-left">
      <v-checkbox
        v-if="showCheckbox"
        touch-target="wrapper" 
        :label="checkboxLabel" :labelled-by="checkboxLabel ? undefined : checkboxTitleId"
        :disabled="checkboxDisabled"
        :checked="checkboxChecked" 
        @click.stop="$emit('checkboxClick', $event)" 
      />
      <slot name="image" />
    </div>
    
    <div class="phone-content">
      <div class="title" :id="checkboxTitleId">
        <slot name="title" />
      </div>
      
      <div class="subtitle-container">
        <slot name="subtitle" />
      </div>
      
      <slot name="actions" />
    </div>
    <slot name="footer" />
  </section>
</template>

<script setup lang="ts">
import { useId } from 'vue'

const checkboxTitleId = useId()
interface Props {
  isSelected?: boolean
  isSelecting?: boolean
  checkboxDisabled?: boolean
  checkboxLabel?: string
  checkboxChecked?: boolean
  showCheckbox?: boolean
}

withDefaults(defineProps<Props>(), {
  isSelected: false,
  isSelecting: false,
  checkboxChecked: false,
  showCheckbox: true,
})

defineEmits<{
  click: [event: MouseEvent]
  mouseover: [event: MouseEvent]
  checkboxClick: [event: MouseEvent]
}>()
</script>