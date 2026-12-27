<template>
  <v-modal @close="emit('close')">
    <template #headline>{{ $t('share_link') }}</template>
    <template #content>
      <v-circular-progress v-if="!share" />
      <ShareFields v-else v-model:name="name" v-model:expiry-hours="expiryHours" borderless :expires-at="share.expiresAt">
        <template #details>
          <ul>
            <v-list-item v-for="item in share.data" :key="item.virtualPath" :title="item.virtualPath" :subtitle="item.realPath">
              <template #start><i-lucide:folder v-if="item.isDir" /><i-material-symbols:draft-outline-rounded v-else /></template>
            </v-list-item>
          </ul>
          <div class="key-value">
            <span class="value">{{ share.url }}</span>
            <v-copy-button :text="share.url" />
          </div>
        </template>
      </ShareFields>
    </template>
    <template #actions>
      <v-text-button @click="emit('close')">{{ $t('cancel') }}</v-text-button>
      <v-filled-button :loading="loading" :disabled="!share" @click="save">{{ $t('save') }}</v-filled-button>
    </template>
  </v-modal>
</template>

<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import ShareFields from '@/components/ShareFields.vue'
import toast from '@/components/toaster'
import { usePageScope } from '@/hooks/page-scope'
import { showActionError } from '@/hooks/show-action-error'
import { gqlFetchOp, getGraphqlContextKey } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { initMutation, updateShareGQL } from '@/lib/api/mutation'
import { shareGQL } from '@/lib/api/query'
import { shareExpiresAt } from '@/lib/share-options'

const props = defineProps<{ id: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const context = getGraphqlContextKey()
const share = shallowRef<GqlResultType<'shareGQL'>['share']>()
const name = ref('')
const expiryHours = ref<number>()
const { mutate, loading } = initMutation({ document: updateShareGQL }, showActionError)

usePageScope(async scope => {
  try {
    const result = await gqlFetchOp('shareGQL', shareGQL, { id: props.id }, { fresh: true })
    if (!scope.active) return
    if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
    share.value = result.data.share
    if (!share.value) {
      toast(t('share_error_not_found_title'), 'error')
      emit('close')
      return
    }
    name.value = share.value.name
    expiryHours.value = share.value.expiresAt ? undefined : 0
  } catch (error) {
    if (!scope.active) return
    if (context === getGraphqlContextKey()) showActionError(error)
    emit('close')
  }
})

async function save() {
  if (!share.value || context !== getGraphqlContextKey()) return
  const { id, data, password, readOnly, expiresAt } = share.value
  const result = await mutate({ id, input: {
    name: name.value.trim(), data, password, readOnly,
    expiresAt: expiryHours.value === undefined ? expiresAt : shareExpiresAt(expiryHours.value),
  } })
  if (result) emit('close')
}
</script>

<style scoped>
ul {
  margin: 0;
  padding: 0;
  max-height: 32vh;
  overflow: auto;
}
</style>
