<template>
  <AudioLibrary v-if="library === 'artists' || library === 'playlists'" :library="library" :item="item" />
  <AudiosView v-else />
</template>

<script setup lang="ts">
import { useRoute } from 'vue-router'
import AudioLibrary from './AudioLibrary.vue'
import AudiosView from './AudiosView.vue'

const { library, item: key } = useRoute().query
const item = typeof key === 'string' ? key : ''
</script>
