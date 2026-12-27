<template>
  <section class="card remote-access-card">
    <header class="card-header remote-access-header">
      <div>
        <h2 class="card-title">{{ $t('remote_access') }}</h2>
        <p>{{ $t('remote_access_description') }}</p>
      </div>
      <v-switch :label="$t('remote_access')" :checked="enabled" :disabled="saving || !localMode" @change="save" />
    </header>
    <RemoteAccessAddresses
      :hostname="hostname"
      :http-port="httpPort"
      :https-port="httpsPort"
      :http-addresses="httpAddresses"
      :https-addresses="httpsAddresses"
      :enabled="enabled"
      :loading-ips="loadingIps"
      :address-error="addressError"
      @edit-port="editPort"
      @retry="loadIps"
      @edit-hostname="editHostname"
      @diagnostics="showDiagnostics"
    />
    <footer v-if="localMode || clientsFailed || count === null || online" class="remote-access-footer" :class="{ online }" aria-live="polite">
      <template v-if="online">
        <span class="online-dot" aria-hidden="true"></span>
        <router-link to="/settings/sessions" class="sessions-link">
          {{ $t('remote_access_clients_online', { count }) }}
        </router-link>
      </template>
      <span v-else-if="clientsFailed">{{ $t('remote_access_clients_unavailable') }}</span>
      <span v-else-if="count === null">{{ $t('loading') }}</span>
      <v-text-button v-if="localMode" class="access-settings-action" @click="openAccessSettings">{{ $t('access_settings') }}</v-text-button>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { openModal } from '@/components/modal'
import { useRemoteAccess } from '@/hooks/remote-access'
import { useHttpServer } from './use-http-server'
import { isLocalMode } from '@/lib/device/local-mode'
import { useMdns } from './use-mdns'
import RemoteAccessAddresses from './RemoteAccessAddresses.vue'
import MdnsDebugModal from './MdnsDebugModal.vue'
import MdnsHostnameDialog from './MdnsHostnameDialog.vue'
import PortEditDialog from './PortEditDialog.vue'

const localMode = isLocalMode()
const { enabled, hostname, saving, save } = useRemoteAccess()
const { httpPort, httpsPort, httpAddresses, httpsAddresses, httpPortOptions, httpsPortOptions, savePort, loadingIps, addressError, loadIps, count, clientsFailed } = useHttpServer()
const { saveHostname } = useMdns()
const online = computed(() => !clientsFailed.value && count.value !== null && count.value > 0)

async function openAccessSettings() {
  await openModal((await import('./AccessSettingsDialog.vue')).default)
}

function editPort(kind: 'http' | 'https') {
  void openModal(PortEditDialog, {
    current: kind === 'http' ? httpPort.value : httpsPort.value,
    options: kind === 'http' ? httpPortOptions.value : httpsPortOptions.value,
    onSave: (port: number) => savePort(kind, port),
  })
}
function editHostname() {
  void openModal(MdnsHostnameDialog, {
    hostname: hostname.value,
    onSave: saveHostname,
  })
}
function showDiagnostics() {
  void openModal(MdnsDebugModal)
}
</script>

<style scoped lang="scss">
.remote-access-header {
  margin-bottom: 24px;
}
.remote-access-header p {
  margin: 4px 0 0;
  color: var(--md-sys-color-on-surface-variant);
  font-size: 0.875rem;
}
.remote-access-header :deep(.feat-switch) {
  margin-top: 4px;
}
.remote-access-footer {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 16px;
  color: var(--md-sys-color-on-surface-variant);
  font-size: 0.875rem;
}
.sessions-link {
  color: inherit;
  text-decoration: none;
}
.access-settings-action {
  margin-inline-start: auto;
}
.remote-access-footer.online {
  color: #247444;
}
:root.dark .remote-access-footer.online {
  color: #88d7a6;
}
.online-dot {
  width: 8px;
  height: 8px;
  flex-shrink: 0;
  border-radius: 50%;
  background: currentColor;
}
</style>
