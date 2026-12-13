<template>
  <DirectoryPickerModal
    :key="selectedId"
    :title="title"
    :description="description"
    :initial-path="selectedId ? '' : initialPath"
    :transfer="{ action, directories: selectedId ? [] : directories, device }"
    @[promptEvent]="choose"
  >
    <template v-if="options.length > 1" #device>
      <label class="device">
        {{ $t('device') }}
        <v-select v-model="selectedId" :options="options" />
      </label>
    </template>
  </DirectoryPickerModal>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { useTempStore } from '@/stores/temp'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { Modal } from '@/components/modal'
import { usePageScope } from '@/hooks/page-scope'
import { bindGraphqlClient, gqlFetch } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { getRemoteClientId } from '@/lib/device/client-id'
import { showActionError } from '@/hooks/show-action-error'

defineProps<{ title: string; description: string; initialPath: string; action: 'copy' | 'move'; directories: string[] }>()
export type FileDestination = { dstDir: string; dstPeerId?: string }
const promptEvent = Modal.EVENT_PROMPT
const emit = defineEmits([Modal.EVENT_PROMPT])
const store = useTempStore()
const selectedId = ref('')
const originId = ref('')
const device = computed(() => {
  if (!selectedId.value) return undefined
  return selectedId.value === originId.value ? '' : selectedId.value
})
type Device = { id: string; name: string; managed: boolean }
const peers = ref<Device[]>([])
const options = computed(() => [
  { value: '', label: store.app.deviceName },
  ...peers.value.map(peer => ({ value: peer.id, label: peer.name })),
])

usePageScope(scope => {
  let revision = 0
  async function load() {
    const request = ++revision
    try {
      const query = 'query { app { clientId } peers { id name managed } }'
      type Devices = { app: { clientId: string }; peers: Device[] }
      const [source, origin] = await Promise.all([
        gqlFetch<Devices>(query, undefined, { fresh: true }),
        getRemoteClientId() ? bindGraphqlClient(false, '')<Devices>(query) : undefined,
      ])
      if (!scope.active || request !== revision) return
      const error = source.errors?.[0] ?? origin?.errors?.[0]
      if (error) throw GqlError.fromGraphql(error)
      originId.value = (origin ?? source).data.app.clientId
      const reachable = new Set(origin?.data.peers.filter(p => p.managed).map(p => p.id))
      peers.value = source.data.peers.filter(p => p.managed && (!origin || p.id === originId.value || reachable.has(p.id)))
      if (selectedId.value && !peers.value.some(p => p.id === selectedId.value)) emit(Modal.EVENT_PROMPT)
    } catch (error) {
      if (scope.active && request === revision) showActionError(error)
    }
  }
  const subscribed = graphqlSubscriptions.canReceive('peersChanged')
  scope.onDispose(graphqlSubscriptions.subscribe('peersChanged', load, undefined, load))
  if (subscribed) void load()
})

function choose(path?: string) {
  if (!path) emit(Modal.EVENT_PROMPT)
  else emit(Modal.EVENT_PROMPT, selectedId.value ? { dstDir: path, dstPeerId: selectedId.value } : { dstDir: path })
}
</script>

<style scoped>
.device {
  display: flex;
  align-items: center;
  gap: 8px;
}

.device :deep(.v-select-trigger) {
  border: 0;
  background-color: var(--md-sys-color-surface-container-high);
  gap: 8px;
  padding: 0 16px;
}
</style>
