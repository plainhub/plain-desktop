<template>
  <DirectoryPickerModal
    :title="title"
    :initial-path="selectedId ? '' : initialPath"
    :transfer="{ action, directories: selectedId ? [] : directories, device }"
    @[promptEvent]="choose"
  >
    <template #summary>
      <div class="transfer-summary">
        <div class="selection-info">
          <div class="previews">
            <span v-for="file in previews" :key="file.path" v-tooltip="file.name">
              <FileThumb :alt="file.name" :is-dir="file.isDir" :extension="file.extension" :thumb-url="fileThumbUrl(store.urlTokenKey, file)" />
            </span>
            <span v-if="files.length > previews.length" class="more">+{{ files.length - previews.length }}</span>
          </div>
          <div v-if="single" class="details">
            <div class="name" :title="single.name">{{ single.name }}</div>
            <div class="subtle">{{ single.isDir ? $t('folder') : [single.extension.toUpperCase(), formatFileSize(single.size)].filter(Boolean).join(' · ') }}</div>
          </div>
          <span v-else>{{ $t('x_selected', { count: files.length.toLocaleString() }) }}</span>
        </div>
        <v-select v-if="options.length > 1" v-model="selectedId" class="device" filled full-width :aria-label="$t('device')" :options="options" />
      </div>
    </template>
  </DirectoryPickerModal>
</template>

<script setup lang="ts">
import { computed, h, ref } from 'vue'
import FileThumb from '@/components/files/FileThumb.vue'
import DeviceTypeIcon from '@/components/DeviceTypeIcon.vue'
import ServerIcon from '~icons/material-symbols/dns-outline'
import { DeviceType } from '@/lib/status'
import { fileThumbUrl, type IFile } from '@/lib/file'
import { formatFileSize } from '@/lib/format'
import { useTempStore } from '@/stores/temp'
import DirectoryPickerModal from '@/components/DirectoryPickerModal.vue'
import { Modal } from '@/components/modal'
import { usePageScope } from '@/hooks/page-scope'
import { bindGraphqlClient, gqlFetch } from '@/lib/api/gql-client'
import { GqlError } from '@/lib/api/gql-error'
import { graphqlSubscriptions } from '@/lib/api/subscription-client'
import { getRemoteClientId } from '@/lib/device/client-id'
import { showActionError } from '@/hooks/show-action-error'

const props = defineProps<{ title: string; files: IFile[]; initialPath: string; action: 'copy' | 'move' }>()
const previews = computed(() => props.files.slice(0, 3))
const single = computed(() => props.files.length === 1 ? props.files[0] : undefined)
const directories = computed(() => props.files.filter(file => file.isDir).map(file => file.path))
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
type Device = { id: string; name: string; managed: boolean; deviceType: DeviceType }
const peers = ref<Device[]>([])
function deviceOption(value: string, label: string, deviceType: DeviceType) {
  return { value, label, icon: deviceType === DeviceType.NAS ? ServerIcon : () => h(DeviceTypeIcon, { deviceType }) }
}
const options = computed(() => [
  deviceOption('', store.app.deviceName, store.app.deviceType),
  ...peers.value.map(peer => deviceOption(peer.id, peer.name, peer.deviceType)),
])

usePageScope(scope => {
  let revision = 0
  async function load() {
    const request = ++revision
    try {
      const query = 'query { app { clientId } peers { id name managed deviceType } }'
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
.transfer-summary,
.selection-info,
.previews {
  display: flex;
  align-items: center;
  gap: 16px;
}

.transfer-summary {
  flex: none;
  justify-content: space-between;
  margin-bottom: 8px;
}

.selection-info {
  min-width: 0;
  font-weight: 500;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.previews {
  gap: 4px;
}

.previews > * {
  width: 48px;
  height: 48px;
  border-radius: 8px;
  overflow: hidden;
  background: var(--md-sys-color-surface-container);
}

.previews img {
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.previews .svg {
  padding: 8px;
  object-fit: contain;
}

.more {
  display: grid;
  place-items: center;
  font-size: 0.875rem;
}

.details {
  flex: 1;
  min-width: 0;
}

.name,
.details .subtle {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.details .subtle {
  font-size: 0.875rem;
  font-weight: 400;
}

.device {
  flex: 0 0 208px;
}

@media (max-width: 703px) {
  .transfer-summary {
    flex-direction: column;
    align-items: stretch;
  }

  .device {
    flex: none;
  }
}
</style>
