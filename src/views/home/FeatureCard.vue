<template>
  <router-link v-slot="{ href, navigate }" :to="to" custom>
    <a :href="href" class="card feature-card" @click="$emit('navigate', navigate($event))">
      <div class="card-icon">
        <slot name="icon" />
      </div>
      <div class="card-content">
        <div class="card-title-row">
          <span v-if="count !== undefined && count >= 0" class="count">{{ count.toLocaleString() }}</span>
          <span class="title">{{ title }}</span>
        </div>
        <slot />
      </div>
    </a>
  </router-link>
</template>

<script setup lang="ts">
defineEmits<{ navigate: [navigation: Promise<unknown>] }>()

defineProps<{
  to: string
  title: string
  count?: number
}>()
</script>
