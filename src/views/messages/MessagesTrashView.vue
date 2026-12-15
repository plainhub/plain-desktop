<template>
  <ListTopBar
    :title="$t('trash')" :total="total" :selected-ids="selectedIds" :checked="checked"
    :all-checked="allChecked" :real-all-checked="realAllChecked" :toggle-all-checked="toggleAllChecked"
  >
    <template #bulk>
      <MessageTrashActions :count="selectedIds.length" :busy="busy" :available="available" @apply="apply(selectedIds, $event)" />
    </template>
  </ListTopBar>
  <VirtualList v-if="items.length" class="scroller" data-key="id" :data-sources="items" :estimate-size="96" @tobottom="loadMore">
    <template #item="{ item, index }">
      <MessageListItem
        :key="item.id"
        :selected="selectedIdSet.has(item.id)"
        :selecting="shiftEffectingIdSet.has(item.id)"
        :checked="shiftEffectingIdSet.has(item.id) ? shouldSelect : selectedIdSet.has(item.id)"
        @toggle="toggleSelect($event, item, index)"
        @click="handleItemClick($event, item, index)"
        @mouseenter="handleMouseOver($event, index)"
      >
        <template #title>{{ getDisplayName(item.address) }}</template>
        <template #time><time class="time" :datetime="item.sentAt">{{ formatDateTime(item.sentAt) }}</time></template>
        <template #actions>
          <MessageTrashActions :count="1" :busy="busy" :available="available" @apply="apply([item.id], $event)" />
        </template>
        <div class="message-body">
          <div v-if="item.body">{{ item.body }}</div>
          <div v-for="attachment in item.attachments" :key="attachment.path">{{ attachment.name || attachment.contentType }}</div>
        </div>
      </MessageListItem>
    </template>
  </VirtualList>
  <NoDataPlaceholder v-else :placeholder-key="listError" :loading="loading" :access="app.access" feature="SMS" />
</template>

<script setup lang="ts">
import { onActivated, onDeactivated, ref } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import VirtualList from '@/components/virtualscroll'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import { useContactName } from '@/hooks/contacts'
import { useListError } from '@/hooks/list-error'
import { showActionError } from '@/hooks/show-action-error'
import { createSmsNotificationRefresh } from '@/hooks/sms-notification-refresh'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import { gqlFetchOp } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import type { Fragment_SmsFragment } from '@/lib/api/graphql/operations'
import { smsGQL } from '@/lib/api/query'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { decodeBase64 } from '@/lib/strutil'
import { useSmsStore } from '@/stores/sms'
import { useTempStore } from '@/stores/temp'
import ListTopBar from '@/components/ListTopBar.vue'
import { useSelectable } from '@/hooks/list'
import { useSmsDelete, useSmsDeleteAvailable } from '@/hooks/sms-delete'
import { useSmsRestore } from '@/hooks/sms-trash'
import { formatDateTime } from '@/lib/format'
import MessageListItem from './MessageListItem.vue'
import MessageTrashActions from './MessageTrashActions.vue'

const { app } = storeToRefs(useTempStore())
const { getDisplayName, loadContacts } = useContactName()
const smsStore = useSmsStore()
const query = ('trash:true ' + decodeBase64(useRoute().query.q?.toString() ?? '')).trim()
const items = ref<Fragment_SmsFragment[]>([])
const {
  total, selectedIds, selectedIdSet, checked, allChecked, realAllChecked, toggleAllChecked,
  shiftEffectingIdSet, shouldSelect, toggleSelect, handleItemClick, handleMouseOver, clearSelection,
} = useSelectable(items)
const { available } = useSmsDeleteAvailable()
const smsDelete = useSmsDelete()
const smsRestore = useSmsRestore()
const busy = ref(false)
const { listError, setListError } = useListError(items, total)
const loading = ref(false)
const pageSize = 50
let version = 0
let stopAccess: () => void

async function load(offset: number) {
  const request = ++version
  loading.value = true
  setListError('')
  try {
    const limit = offset ? pageSize : Math.max(items.value.length, pageSize)
    const result = await gqlFetchOp('smsGQL', smsGQL, { query, offset, limit }, { fresh: true })
    if (request !== version) return
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    const { sms, smsCount } = result.data!
    items.value = offset ? items.value.concat(sms) : sms
    total.value = smsCount
  } catch (error) {
    if (request !== version) return
    if (error instanceof GqlError && error.code === AccessErrorCode.NoPermission) setListError(error.code)
    else showActionError(error)
  } finally {
    if (request === version) loading.value = false
  }
}

function loadMore() {
  if (!loading.value && items.value.length < total.value) void load(items.value.length)
}

async function apply(ids: string[], permanent: boolean) {
  if (busy.value || !ids.length || (permanent && !available.value)) return
  busy.value = true
  try {
    const target = `trash:true ids:${ids.join(',')}`
    const success = await (permanent ? smsDelete.delete(target) : smsRestore.restore(target))
    if (!success) return
    clearSelection()
    await refreshList()
  } finally {
    busy.value = false
  }
}

function refreshList() {
  return Promise.all([smsStore.fetchCounts(true), load(0)])
}

const refresh = createSmsNotificationRefresh(refreshList, () => loadContacts(true))

onActivated(() => {
  void loadContacts(true)
  void load(0)
  refresh.subscribe()
  stopAccess = graphqlSubscriptions.subscribe('accessUpdated', refreshList)
})

onDeactivated(() => {
  clearSelection()
  version++
  refresh.unsubscribe()
  stopAccess()
  items.value = []
})
</script>

<style scoped>
.message-body {
  margin-inline-start: 40px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
</style>
