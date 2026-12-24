<template>
  <LayoutPanel as="div" v-slot="{ compact }" class="card content">
    <feed-entry-skeleton-view v-if="loading && !entry" />
    <article v-else-if="entry">
      <feed-entry-toolbar
        :entry="entry"
        :data-type="dataType"
        :tags="tags ?? []"
        :sync-content-loading="syncContentLoading"
        :is-phone="compact"
        @view-feed="viewFeed"
        @sync-content="syncContent"
        @print="print"
        @decrease-font-size="mainStore.decreaseFeedEntryFontSize"
        @increase-font-size="mainStore.increaseFeedEntryFontSize"
        @reset-font-size="mainStore.resetFeedEntryFontSize"
        @close="backToList"
      />
      <div class="article-title" :style="{ fontSize: (mainStore.feedEntryFontSize * 1.5) + 'px' }">
        {{ entry?.title }}
      </div>
      <MarkdownContent :style="{ fontSize: mainStore.feedEntryFontSize + 'px' }" :html="markdown" />
    </article>
  </LayoutPanel>
</template>

<script setup lang="ts">
import MarkdownContent from '@/components/MarkdownContent.vue'
import LayoutPanel from '@/components/LayoutPanel.vue'
import FeedEntryToolbar from '@/views/feeds/FeedEntryToolbar.vue'
import { useFeedEntry } from '@/hooks/feed-entry'

const {
  entry, tags, markdown, loading, dataType, mainStore,
  syncContentLoading, viewFeed, syncContent, print, backToList,
} = useFeedEntry()
</script>
<style lang="scss">
.main-feed-entry .content {
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 16px;

  .top-app-bar,
  .md-container {
    padding-inline: 0;
  }
}
</style>
<style lang="scss" scoped>
.article-title {
  font-size: 1.5rem;
  font-weight: bold;
  margin-bottom: 16px;
}
</style>
