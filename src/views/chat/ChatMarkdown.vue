<template>
  <div class="chat-markdown md-container" v-html="renderChatMarkdown(text)"></div>
</template>

<script setup lang="ts">
import { renderChatMarkdown } from '@/lib/chat/chat-markdown'

defineProps<{ text: string }>()
</script>
