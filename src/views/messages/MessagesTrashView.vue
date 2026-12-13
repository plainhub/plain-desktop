<template>
  <div class="top-app-bar">
    <div class="title">{{ $t('trash') }}</div>
  </div>
  <VirtualList v-if="items.length" class="scroller" data-key="id" :data-sources="items" :estimate-size="96" @tobottom="loadMore">
    <template #item="{ item }">
      <MessageTrashItem :key="item.id" :item="item" :name="getDisplayName(item.address)" @changed="onChanged" />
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
import MessageTrashItem from './MessageTrashItem.vue'

const { app } = storeToRefs(useTempStore())
const { getDisplayName, loadContacts } = useContactName()
const smsStore = useSmsStore()
const query = ('trash:true ' + decodeBase64(useRoute().query.q?.toString() ?? '')).trim()
const items = ref<Fragment_SmsFragment[]>([])
const total = ref(0)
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

function onChanged() {
  void smsStore.fetchCounts(true)
  void load(0)
}

const refresh = createSmsNotificationRefresh(() => load(0), () => loadContacts(true))

onActivated(() => {
  void loadContacts(true)
  void load(0)
  refresh.subscribe()
  stopAccess = graphqlSubscriptions.subscribe('accessUpdated', () => load(0))
})

onDeactivated(() => {
  version++
  refresh.unsubscribe()
  stopAccess()
  items.value = []
})
</script>
