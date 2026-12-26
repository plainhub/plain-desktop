<template>
  <Sidebar2 :detail="!!route.params.threadId" :inert="switching">
    <ListTopBar
      v-if="!isArchived"
      :title="$t('page_title.conversations')"
      :total="total"
      :selected-ids="selectedIds"
      :checked="checked"
      :all-checked="allChecked"
      :real-all-checked="realAllChecked"
      :toggle-all-checked="toggleAllChecked"
    >
      <template #bulk>
        <v-icon-button :aria-label="$t('archive_conversation')" v-tooltip="$t('archive_conversation')" @click.stop="archiveConversations(selectedIds)">
          <i-lucide:archive />
        </v-icon-button>
      </template>
      <template #actions>
        <v-dropdown v-model="sortMenuVisible">
          <template #trigger>
            <v-icon-button :aria-label="$t('sort')" v-tooltip="$t('sort')">
              <i-material-symbols:sort-rounded />
            </v-icon-button>
          </template>
          <button
            v-for="item in sortItems"
            :key="item.value"
            type="button"
            class="dropdown-item"
            :class="{ selected: item.value === mainStore.conversationSortBy }" :aria-pressed="item.value === mainStore.conversationSortBy"
            @click="mainStore.conversationSortBy = item.value; sortMenuVisible = false"
          >
            {{ $t(item.label) }}
          </button>
        </v-dropdown>
        <v-icon-button :aria-label="$t('export_sms')" v-tooltip="$t('export_sms')" @click.stop="openExport">
          <i-material-symbols:download-rounded />
        </v-icon-button>
        <v-icon-button :aria-label="$t('send_sms')" v-tooltip="$t('send_sms')" @click.stop="openSendSms()">
          <i-material-symbols:sms-outline-rounded />
        </v-icon-button>
      </template>
    </ListTopBar>
    <ListTopBar
      v-else
      :title="$t('archived')"
      :total="total"
      :selected-ids="selectedIds"
      :checked="checked"
      :all-checked="allChecked"
      :real-all-checked="realAllChecked"
      :toggle-all-checked="toggleAllChecked"
    >
      <template #bulk>
        <v-icon-button :aria-label="$t('unarchive')" v-tooltip="$t('unarchive')" @click.stop="unarchiveConversations(selectedIds)">
          <i-material-symbols:unarchive-outline-rounded />
        </v-icon-button>
      </template>
    </ListTopBar>

    <conversation-skeleton-list v-if="showSkeleton" />

    <VirtualList v-if="conversations.length > 0" :key="displayedQuery" class="scroller" :data-key="'id'" :data-sources="sortedConversations" :estimate-size="80" @tobottom="loadMore">
      <template #item="{ index, item }">
        <a :aria-label="getConversationDisplayName(item)" class="item-link" :href="`/messages/${isArchived ? 'archived/' : ''}${item.id}`" @click.prevent="openConversation(item)">
          <MessageListItem
            :selected="selectedIds.includes(item.id) || item.id == route.params.threadId"
            :selecting="shiftEffectingIds.includes(item.id)"
            :checked="shiftEffectingIds.includes(item.id) ? shouldSelect : selectedIds.includes(item.id)"
            @toggle="toggleSelect($event, item, index)"
            @click.stop.prevent="handleItemClick($event, item, index, () => openConversation(item))"
            @mouseenter.stop="handleMouseOver($event, index)"
          >
            <template #title>{{ getConversationDisplayName(item) }}<span class="count">({{ item.messageCount.toLocaleString() }})</span></template>
            <template #time><span v-tooltip="formatDateTime(item.lastMessageAt)" class="time">{{ formatTimeAgo(item.lastMessageAt) }}</span></template>
            <span class="number"><field-id :id="index + 1" :raw="item" /></span>
            <span class="text">{{ item.snippet || '-' }}</span>
          </MessageListItem>
        </a>
      </template>
      <template #footer>
        <v-circular-progress v-if="!noMore" indeterminate class="sm" />
      </template>
    </VirtualList>

    <template v-if="!loading && !switching && conversations.length === 0">
      <NoDataPlaceholder :placeholder-key="listError" :loading="loading" :access="app.access" feature="SMS" />
    </template>
  </Sidebar2>
</template>

<script setup lang="ts">
import { formatTimeAgo, formatDateTime } from '@/lib/format'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import VirtualList from '@/components/virtualscroll'
import { useDelayedEmptyListSkeleton } from '@/hooks/list-loading'
import { sortItems, useMessagesSidebar } from '@/hooks/messages-sidebar'
import MessageListItem from './MessageListItem.vue'
import ConversationSkeletonList from './ConversationSkeletonList.vue'

const {
  mainStore, app, route, isArchived,
  sortMenuVisible, noMore, conversations, sortedConversations, loading, listError, displayedQuery, switching,
  getConversationDisplayName,
  loadMore, openConversation, openSendSms, openExport,
  archiveConversations, unarchiveConversations,
  total, selectedIds, allChecked, realAllChecked, checked, shouldSelect, shiftEffectingIds,
  toggleAllChecked, toggleSelect, handleItemClick, handleMouseOver,
} = useMessagesSidebar()
const showSkeleton = useDelayedEmptyListSkeleton(loading, conversations)
</script>
