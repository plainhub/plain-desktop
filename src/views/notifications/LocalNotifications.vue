<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button :aria-label="$t('close')" v-tooltip="$t('close')" class="btn-icon" @click.prevent="store.quick = ''">
        <i-material-symbols:arrow-back-rounded />
      </button>
      <div class="title">
        {{ $t('header_actions.notifications') }}
        <span v-if="total" class="count-pill">{{ total }}</span>
      </div>
      <div class="actions">
        <volume-button v-model="notificationVolume" :label="$t(notificationVolume === 0 ? 'notification_sound_off' : 'notification_sound_on')" />
      </div>
    </div>

    <div class="quick-content-body peer-groups">
      <PeerGroupShell
          v-for="g in groups"
          :key="g.peerId"
          :name="g.name"
          :device-type="g.deviceType"
          :online="g.online"
          :count="g.items.length"
          :clearable="!g.loading"
          :clear-prompt="$t('notifications_confirm_clear', { name: g.name })"
          @clear="clearGroup(g.peerId)"
        >
          <template v-if="g.items.length">
            <notification-item
              v-for="item in g.items"
              :key="item.id"
              :item="item"
              :replying="replyingId === replyKey(g.peerId, item.id)"
              :sending="replySending"
              :deletable="g.online"
              @reply="startReply(g.peerId, item.id, $event)"
              @cancel-reply="cancelReply"
              @send="sendReply(g.peerId, item.id, $event)"
              @delete="deleteItem(g.peerId, item.id)"
            />
          </template>
          <NoDataPlaceholder v-else :loading="g.loading" :online="g.online" :peer-id="g.peerId" :access="g.access" feature="NOTIFICATIONS" />
      </PeerGroupShell>
      <NoDataPlaceholder v-if="!groups.length" :loading="groups.some((g) => g.loading)" />
    </div>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia'
import PeerGroupShell from '@/components/PeerGroupShell.vue'
import NotificationItem from '@/components/NotificationItem.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import VolumeButton from '@/components/VolumeButton.vue'
import { useMainStore } from '@/stores/main'
import { useLocalNotifications } from './local-notifications'

const store = useMainStore()
const { notificationVolume } = storeToRefs(store)

const replyKey = (peerId: string, id: string) => `${peerId}:${id}`

const {
  groups, total,
  replyingId, replySending,
  startReply, cancelReply, sendReply,
  deleteItem, clearGroup,
} = useLocalNotifications()
</script>
