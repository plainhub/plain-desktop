<template>
  <template v-if="shares.length">
    <div class="section-title">{{ $t('share_links') }}</div>
    <ul class="nav">
      <SidebarListItem
        v-for="share in shares" :key="share.id" :title="share.name || share.id"
        :subtitle="expiryLabel(share.expiresAt)" @click="editing = share.id"
      >
        <template #start><i-lucide:link /></template>
        <template #actions>
          <v-icon-button
            :id="'delete-share-' + share.id" v-tooltip="$t('delete')" class="sm"
            :aria-label="`${$t('delete')}: ${share.name || share.id}`"
            @click.stop="removing = share"
          >
            <i-material-symbols:delete-outline-rounded />
          </v-icon-button>
        </template>
      </SidebarListItem>
    </ul>
    <DeleteConfirmPopup
      v-if="removing" :model-value="true" :anchor="'delete-share-' + removing.id"
      :name="removing.name || removing.id" :loading="loading"
      @update:model-value="removing = undefined" @confirm="remove"
    />
    <EditShareModal v-if="editing" :id="editing" :key="editing" @close="editing = undefined" />
  </template>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { usePageScope } from '@/hooks/page-scope'
import { showActionError } from '@/hooks/show-action-error'
import { deleteShareGQL, initMutation } from '@/lib/api/mutation'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import type { SubscriptionResults } from '@/lib/api/subscription-results'
import { formatDateTime } from '@/lib/format'

const EditShareModal = defineAsyncComponent(() => import('./EditShareModal.vue'))
type Shares = SubscriptionResults['sharesChanged']
const { t } = useI18n()
const shares = shallowRef<Shares>([])
const editing = ref<string>()
const removing = shallowRef<Shares[number]>()
const { mutate, loading } = initMutation({ document: deleteShareGQL }, showActionError)
const now = ref(Date.now())

function expiryLabel(expiresAt?: string | null) {
  if (!expiresAt) return t('share_expiry_never')
  return Date.parse(expiresAt) <= now.value ? t('share_expired') : t('share_expires_on', { date: formatDateTime(expiresAt) })
}

async function remove() {
  const share = removing.value
  if (share && await mutate({ id: share.id }) && removing.value === share) removing.value = undefined
}

usePageScope(scope => {
  let timer: ReturnType<typeof setTimeout>
  function updateExpiry() {
    clearTimeout(timer)
    now.value = Date.now()
    let next = Infinity
    for (const { expiresAt } of shares.value) {
      if (!expiresAt) continue
      const time = Date.parse(expiresAt)
      if (time > now.value) next = Math.min(next, time)
    }
    if (next !== Infinity) timer = setTimeout(updateExpiry, Math.min(next - now.value, 2_147_483_647))
  }
  function clear() {
    clearTimeout(timer)
    shares.value = []
    editing.value = undefined
    removing.value = undefined
  }
  scope.onDispose(clear)
  scope.onDispose(graphqlSubscriptions.onConnectionChange(connected => { if (!connected) clear() }))
  scope.onDispose(graphqlSubscriptions.subscribe('sharesChanged', rows => {
    shares.value = rows
    if (editing.value && !rows.some(row => row.id === editing.value)) editing.value = undefined
    if (removing.value) removing.value = rows.find(row => row.id === removing.value?.id)
    updateExpiry()
  }, clear, clear))
})
</script>
