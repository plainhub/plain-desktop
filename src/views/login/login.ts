import { PairingErrorCode } from '@/lib/api/pairing-error-code'
import { AuthErrorCode } from '@/lib/api/auth-error-code'
import { computed, ref, watch } from 'vue'
import { base64ToArrayBuffer } from '@/lib/strutil'
import type { BrowserIdentity } from '@/lib/device/login-peers'
import { useI18n } from 'vue-i18n'
import router from '@/plugins/router'
import { getApiBaseUrl, getPendingLoginDevice, clearPendingLoginDevice } from '@/lib/api/api'
import type { InitResult } from '@/lib/api/init'
import { getCurrentAuthToken, clearCurrentSession } from '@/lib/device/current'
import { findLoginPeer, saveBrowserSession, saveBrowserIdentity, getBrowserIdentity, replaceBrowserIdentity, forgetBrowserIdentity, preloadLoginPeers } from '@/lib/device/login-peers'
import { DeviceType } from '@/lib/status'
import { getRemoteClientId, getDesktopClientId } from '@/lib/device/client-id'
import { deviceRoutePath } from '@/lib/device/route'
import { loginErrorMessage, pairingErrorMessage } from '@/lib/api/login-error'
import { bindGraphqlClient } from '@/lib/api/gql-client'
import type { SubscriptionClient } from '@/lib/api/subscription-client'
import { createPairing } from '@/lib/device/pairing'

type UseLoginOptions = {
  redirectOnSuccess?: boolean
  onSuccess?: () => void | Promise<void>
  subscriptions?: SubscriptionClient
  managedDeviceId?: string
  managedOrigin?: boolean
}

export function getSafeRedirect(redirect: unknown): string {
  const value = Array.isArray(redirect) ? redirect[0] : redirect
  if (typeof value !== 'string' || !value.startsWith('/')) return '/'
  try {
    const url = new URL(value, window.location.origin)
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : '/'
  } catch { return '/' }
}

export function useLogin(options: UseLoginOptions = {}) {
  const { t } = useI18n()
  const showError = ref(false)
  const webAccessDisabled = ref(true)
  const showConfirm = ref(false)
  const verificationCode = ref('')
  const error = ref('')
  const showPasswordInput = ref(false)
  const password = ref('')
  const passwordError = ref('')
  const isSubmitting = ref(false)
  const redirectOnSuccess = options.redirectOnSuccess !== false
  let changedIdentity: { previous: BrowserIdentity; publicKey: string; opaquePublicKey?: string } | undefined
  let trustedIdentity: typeof changedIdentity
  let lastInitSignaturePublicKey = ''
  let lastInitOpaquePublicKey: string | undefined
  let pendingLoginController: AbortController | null = null
  const managedDeviceId = options.managedDeviceId
  const pairing = __IS_TAURI__ || managedDeviceId
    ? createPairing(options.subscriptions, !__IS_TAURI__ && managedDeviceId ? bindGraphqlClient(options.managedOrigin) : undefined)
    : null
  const pairingTrust = computed(() => {
    const state = pairing?.state.value
    return state?.phase === 'TRUST_REQUIRED' ? state : null
  })
  let nativeActive = true
  watch(() => pairing?.state.value, async (state) => {
    if (!state || !nativeActive) return
    showConfirm.value = state.phase === 'PAIRING'
    verificationCode.value = state.verificationCode || ''
    showPasswordInput.value = state.phase === 'PASSWORD_REQUIRED' || state.phase === 'FAILED' && state.error === PairingErrorCode.InvalidPassword
    isSubmitting.value = !['PASSWORD_REQUIRED', 'TRUST_REQUIRED', 'SUCCEEDED', 'FAILED', 'CANCELED'].includes(state.phase)
    if (state.phase === 'FAILED' || state.error === PairingErrorCode.InvalidPassword) { showError.value = true; error.value = pairingErrorMessage(state.error) }
    if (state.phase === 'SUCCEEDED' && state.deviceId) {
      if (!managedDeviceId) {
        await preloadLoginPeers()
        if (!nativeActive) return
        clearPendingLoginDevice()
      }
      await finishLoginSuccess(managedDeviceId ? undefined : state.deviceId)
    }
  })

  async function startPairing(submittedPassword?: string) {
    if (!pairing) return
    webAccessDisabled.value = false
    isSubmitting.value = true
    showError.value = false
    error.value = ''
    const pending = getPendingLoginDevice()
    const current = findLoginPeer(getRemoteClientId())
    try {
      if (managedDeviceId) {
        await pairing.start({ peerId: managedDeviceId, mode: 'MANAGE', password: submittedPassword })
        return
      }
      const peerId = pending?.id || current?.id
      if (!peerId) throw new Error('peer_unavailable')
      await pairing.start({ peerId, mode: 'MANAGE', password: submittedPassword })
    } catch (e) { isSubmitting.value = false; showError.value = true; error.value = pairingErrorMessage(e) }
  }


  async function finishLoginSuccess(deviceId?: string) {
    if (options.onSuccess) {
      await options.onSuccess()
    }
    if (redirectOnSuccess) {
      window.location.href = deviceRoutePath(getSafeRedirect(router.currentRoute.value.query['redirect']), deviceId)
    }
  }

  // Returns true when the stored token was accepted and login completed.
  function applyInitResult(result: InitResult): boolean {
    if (result.data?.remoteAccess === false) {
      showError.value = true; webAccessDisabled.value = true; error.value = AuthErrorCode.RemoteAccessDisabled; return false
    }
    webAccessDisabled.value = false
    const initData = result.data
    changedIdentity = undefined
    lastInitOpaquePublicKey = initData?.opaquePublicKey
    if (initData?.signaturePublicKey) {
      lastInitSignaturePublicKey = initData.signaturePublicKey
    }
    if (result.status !== 200 || initData?.remoteAccess !== true || typeof initData.authenticated !== 'boolean' || typeof initData.passwordRequired !== 'boolean') {
      showError.value = true; webAccessDisabled.value = true; error.value = loginErrorMessage(AuthErrorCode.InternalError); return false
    }
    showPasswordInput.value = initData.passwordRequired
    try {
      const saved = getBrowserIdentity()
      const trusted = trustedIdentity || saved
      if (trusted && (trusted.publicKey !== initData.signaturePublicKey ||
        trusted.opaquePublicKey && initData.passwordRequired && trusted.opaquePublicKey !== initData.opaquePublicKey)) {
        trustedIdentity = undefined
        if (saved) {
          const changes = [
            { previous: saved.publicKey, next: initData.signaturePublicKey },
            ...(initData.passwordRequired && saved.opaquePublicKey ? [{ previous: saved.opaquePublicKey, next: initData.opaquePublicKey || '' }] : []),
          ].filter(change => change.previous !== change.next)
          if (changes.every(change => base64ToArrayBuffer(change.next).length === 32)) {
            changedIdentity = { previous: saved, publicKey: initData.signaturePublicKey, opaquePublicKey: initData.opaquePublicKey }
          }
        }
        throw AuthErrorCode.PeerIdentityChanged
      }
    } catch {
      showError.value = true; error.value = 'login.PEER_IDENTITY_CHANGED'; webAccessDisabled.value = true; return false
    }
    if (initData.authenticated && getCurrentAuthToken()) {
      void finishLoginSuccess()
      return true
    }
    if (!initData.authenticated) void clearCurrentSession().catch(console.error)
    password.value = ''
    showPasswordInput.value = initData.passwordRequired
    return false
  }

  async function onSubmit() {
    if (isSubmitting.value || webAccessDisabled.value || pairingTrust.value) return
    if (pairing) {
      if (showPasswordInput.value && !password.value) { passwordError.value = 'valid.required'; return }
      passwordError.value = ''
      showError.value = false
      isSubmitting.value = true
      try {
        if (pairing.state.value?.phase === 'PASSWORD_REQUIRED') await pairing.submit(password.value)
        else await startPairing(showPasswordInput.value ? password.value : undefined)
        password.value = ''
      } catch (e) { isSubmitting.value = false; showError.value = true; error.value = pairingErrorMessage(e) }
      return
    }
    if (showPasswordInput.value && !password.value?.trim()) { passwordError.value = 'valid.required'; return }
    passwordError.value = ''
    isSubmitting.value = true
    const controller = new AbortController()
    pendingLoginController = controller
    showError.value = false; error.value = ''

    const submittedPassword = showPasswordInput.value ? password.value : undefined
    password.value = ''
    const myClientId = getDesktopClientId()

    try {
      const { performLoginHandshake } = await import('@/lib/api/login-handshake')
      const approved = trustedIdentity
      const savedIdentity = getBrowserIdentity()
      const identity = approved || savedIdentity
      const { deviceId, token, signaturePublicKey, opaquePublicKey } = await performLoginHandshake({
        passwordRequired: showPasswordInput.value,
        password: submittedPassword,
        initOpaquePublicKey: lastInitOpaquePublicKey,
        storedOpaquePublicKey: identity?.opaquePublicKey,
        clientId: myClientId,
        storedSignaturePublicKey: identity?.publicKey,
        expectedDeviceId: approved ? undefined : savedIdentity?.deviceId,
        initSignaturePublicKey: lastInitSignaturePublicKey,
        onPending: (code) => { verificationCode.value = code || ''; showConfirm.value = true },
        signal: controller.signal,
      })

      if (controller.signal.aborted) return
      if (approved) {
        if (trustedIdentity !== approved) throw AuthErrorCode.PeerIdentityChanged
        replaceBrowserIdentity(approved.previous, { deviceId, publicKey: signaturePublicKey, opaquePublicKey })
        trustedIdentity = undefined
      } else {
        saveBrowserIdentity(deviceId, signaturePublicKey, opaquePublicKey)
      }
      saveBrowserSession(token)
      clearPendingLoginDevice()
      void finishLoginSuccess()
    } catch (e) {
      if (controller.signal.aborted) return
      showError.value = true; showConfirm.value = false
      error.value = loginErrorMessage(e)
    } finally {
      if (pendingLoginController === controller) pendingLoginController = null
      isSubmitting.value = false
    }
  }

  function cancel() {
    pendingLoginController?.abort()
    void pairing?.cancel()
    showConfirm.value = false; showError.value = false; isSubmitting.value = false
  }

  async function confirmPairingTrust() {
    const state = pairingTrust.value
    if (!pairing || !state || isSubmitting.value) return
    isSubmitting.value = true
    showError.value = false
    try {
      await pairing.confirm(state.deviceId)
    } catch (reason) {
      isSubmitting.value = false
      showError.value = true
      error.value = pairingErrorMessage(reason)
    }
  }

  async function confirmIdentityChange() {
    cancel()
    if (!changedIdentity) {
      forgetBrowserIdentity()
      await clearCurrentSession()
      window.location.reload()
      return
    }
    trustedIdentity = changedIdentity
    changedIdentity = undefined
    webAccessDisabled.value = false
    password.value = ''
  }

  return {
    showError, webAccessDisabled, showConfirm, pairingTrust, verificationCode, error, showPasswordInput,
    password, passwordError, isSubmitting, onSubmit, cancel, confirmPairingTrust, confirmIdentityChange, t, applyInitResult, startPairing,
    dispose: () => { nativeActive = false; pairing?.dispose(); pendingLoginController?.abort() },
  }
}
