<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button :aria-label="$t('close')" v-tooltip="$t('close')" class="btn-icon" @click.prevent="store.quick = ''">
        <i-material-symbols:arrow-back-rounded />
      </button>
      <div class="title">
        {{ $t('header_actions.notifications') }}
        <span v-if="notifications.length" class="count-pill">{{ notifications.length }}</span>
        <WarningDropdown
          v-if="hasNotificationWarning"
          v-model="warningMenuVisible"
          :message="notificationWarningMessage"
          :action-label="notificationWarningAction?.text"
          @action="notificationWarningAction?.action()"
        />
      </div>
      <div class="actions">
        <volume-button v-model="notificationVolume" :label="$t(notificationVolume === 0 ? 'notification_sound_off' : 'notification_sound_on')" />
        <button :aria-label="$t('clear_list')" v-if="notifications.length" v-tooltip="$t('clear_list')" class="btn-icon" @click.prevent="clearAll">
          <i-material-symbols:delete-forever-outline-rounded />
        </button>
      </div>
    </div>

    <div class="quick-content-body">
      <section v-if="notifications.length" class="quick-list">
        <notification-item
          v-for="item in notifications"
          :key="item.id"
          :item="item"
          :replying="replyingId === item.id"
          :sending="replySending"
          @reply="startReply(item.id, $event)"
          @cancel-reply="cancelReply"
          @send="sendReply(item.id, $event)"
          @delete="deleteItem(item)"
        />
      </section>
      <NoDataPlaceholder :placeholder-key="listError" v-else :loading="loading" :access="app.access" feature="NOTIFICATIONS" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import VolumeButton from '@/components/VolumeButton.vue'
import NotificationItem from '@/components/NotificationItem.vue'
import { useNotifications } from './notifications'

const warningMenuVisible = ref(false)

const {
  store, app, notificationVolume, notifications, listError, loading,
  hasNotificationWarning, notificationWarningMessage, notificationWarningAction,
  replyingId, replySending,
  startReply, cancelReply, sendReply, deleteItem, clearAll,
} = useNotifications()
</script>
