<template>
  <div class="login-view">
    <AuthShell>
      <LoginForm ref="loginFormRef" />
    </AuthShell>
    <HttpSecurityNotice />
  </div>
</template>
<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import AuthShell from '@/components/AuthShell.vue'
import HttpSecurityNotice from '@/components/HttpSecurityNotice.vue'
import LoginForm from './LoginForm.vue'
import { getApiHost, setPendingLoginDevice } from '@/lib/api/api'
import { requestInit } from '@/lib/api/init'
import { DeviceType } from '@/lib/status'
import { getRemoteClientId } from '@/lib/device/client-id'
import { findLoginPeer } from '@/lib/device/login-peers'

const loginFormRef = ref<InstanceType<typeof LoginForm> | null>(null)

onMounted(() => {
  if (!__IS_TAURI__) setPendingLoginDevice({
    name: window.location.host,
    host: getApiHost(),
    deviceType: DeviceType.OTHER,
  })
  initializeLoginForm().catch(() => {})
})

async function initializeLoginForm() {
  await nextTick()
  if (!loginFormRef.value) {
    throw new Error('login_form_not_ready')
  }
  if (__IS_TAURI__) {
    if (findLoginPeer(getRemoteClientId())) await loginFormRef.value.startPairing()
    return
  }
  const result = await requestInit()
  await loginFormRef.value.init(result)
}
</script>

<style scoped>
.login-view {
  padding-bottom: 24px;
}
</style>
