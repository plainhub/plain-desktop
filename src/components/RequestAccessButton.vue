<template>
  <component :is="filled ? VFilledButton : VTextButton" :loading="mutating" @click="openSettings"><slot>{{ $t('open_access_settings') }}</slot></component>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import VFilledButton from '@/components/base/VFilledButton.vue'
import VTextButton from '@/components/base/VTextButton.vue'
import { AccessErrorCode } from '@/lib/api/access-error-code'
import type { AccessFeature } from '@/lib/interfaces'
import { showActionError } from '@/hooks/show-action-error'
import { GqlError } from '@/lib/api/gql-error'
import { requestAccessGQL, initMutation } from '@/lib/api/mutation'
import { gqlFetchPeer } from '@/lib/api/peer-client'
import { findLoginPeer } from '@/lib/device/login-peers'
import tapPhone from '@/plugins/tapphone'
import toast from '@/components/toaster'

const props = defineProps<{ feature: AccessFeature, peerId?: string, filled?: boolean }>()
const { t } = useI18n()
const { mutate, loading: mutating } = initMutation({ document: requestAccessGQL }, showActionError)

async function openSettings() {
  const variables = { feature: props.feature }
  tapPhone(t('check_phone'))
  try {
    let result
    if (props.peerId) {
      const peer = findLoginPeer(props.peerId)
      if (!peer) { tapPhone(''); toast(t('offline'), 'error'); return }
      result = await gqlFetchPeer(peer, requestAccessGQL, variables)
    } else {
      result = await mutate(variables)
    }
    if (result == null) { tapPhone(''); return }
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    if (result.data?.requestAccess === false) {
      tapPhone('')
      toast(t(AccessErrorCode.NoPermission), 'error')
    }
  } catch (error) {
    tapPhone('')
    toast(t(error instanceof Error ? error.message : String(error)), 'error')
  }
}
</script>
