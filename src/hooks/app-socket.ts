import { isPairingActive } from '@/lib/device/pairing'
import { isLocalMode } from '@/lib/device/local-mode'
import type { PeerTransportSnapshot } from '@/lib/chat/peer-cacher'
import { graphqlSubscriptions, SubscriptionClient } from '@/lib/api/subscription-client'
import { openNative } from '@/lib/api/subscription-connection'
import { subscriptionOperations } from '@/lib/api/subscription-operations'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import emitter from '@/plugins/eventbus'
import toast from '@/components/toaster'
import { setLocalServerPort, setLocalServerHttpsPort } from '@/lib/api/api'
import { preloadLoginPeers } from '@/lib/device/login-peers'
import { changeColor, getCurrentMode } from '@/lib/theme'
import { preload as preloadPrefs } from '@/lib/prefs/core'
import { apply as applyAppearance } from '@/lib/prefs/appearance'
import { readLocalServer } from '@/lib/api/local-server'
import { showDesktopNotification } from '@/lib/desktop-notification'
import type { PairingRequest } from '@/lib/pairing-types'


export function useAppSocket() {
  const { t } = useI18n()
  document.title = 'PlainApp'

  const route = useRoute()
  const connected = ref<boolean | null>(null)
  const showDisconnectBanner = computed(() => route.name !== 'login' && connected.value === false)
  const tapPhoneMessage = ref('')
  let disposed = false
  let stopPrefsChanges: (() => void) | undefined
  let stopHttpStatus: (() => void) | undefined
  let stopConnection: (() => void) | undefined
  let prefsRefresh = Promise.resolve()

  const closeTapPhone = () => {
    tapPhoneMessage.value = ''
  }

  const pairingNotices = new Map<string, PairingRequest>()
  async function notifyIncomingPairing(request: PairingRequest) {
    const previous = pairingNotices.get(request.fromId)
    if (previous?.verificationCode === request.verificationCode) return
    pairingNotices.set(request.fromId, request)
    const { getAllWindows, getCurrentWindow, UserAttentionType } = await import('@tauri-apps/api/window')
    const windows = await getAllWindows()
    const appWindows = windows.filter(({ label }) => label === 'main' || label.startsWith('window-'))
    const owner = appWindows.find(({ label }) => label === 'main') ?? appWindows.sort((a, b) => a.label.localeCompare(b.label))[0]
    const window = getCurrentWindow()
    if (owner?.label !== window.label) return
    const foreground = await Promise.all(appWindows.map(async window => await window.isFocused() && !await window.isMinimized()))
    if (foreground.some(Boolean)) return
    if (disposed || pairingNotices.get(request.fromId) !== request) return
    try {
      if (await showDesktopNotification({ title: t('pair_request') }, false)) return
    } catch (error) {
      console.warn('Pairing notification could not be sent', error)
    }
    if (disposed || pairingNotices.get(request.fromId) !== request) return
    await window.requestUserAttention(UserAttentionType.Informational)
  }

  const stopSubscriptions: (() => void)[] = []
  onUnmounted(() => stopSubscriptions.forEach(stop => stop()))
  onMounted(() => {
    emitter.on('toast', (r: string) => toast(t(r), 'error'))
    emitter.on('tap_phone', (r: string) => {
      tapPhoneMessage.value = r
    })
    // A permission change on the phone resolves whatever "check phone" flow
    // the banner was pointing at (grant permission / toggle access switch).
    stopSubscriptions.push(graphqlSubscriptions.subscribe('accessUpdated', () => {
      tapPhoneMessage.value = ''
    }))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('actionFinished', result => {
      emitter.emit('media_action_finished', result)
    }, () => emitter.emit('media_action_finished', null)))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('pairingCompleted', (result) => {
      pairingNotices.delete(result.deviceId)
      emitter.emit('PAIRING_COMPLETED', { ...result, error: '' })
    }))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('pairingRequested', (request) => {
      if (isPairingActive(request.fromId)) return
      emitter.emit('PAIRING_REQUESTED', request)
      if (isLocalMode()) return notifyIncomingPairing(request)
    }))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('pairingStarted', (result) => emitter.emit('PAIRING_STARTED', { ...result, error: result.error ?? '' })))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('pairingFailed', (result) => {
      pairingNotices.delete(result.deviceId)
      emitter.emit('PAIRING_FAILED', { ...result, error: result.error ?? '' })
    }))
    stopSubscriptions.push(graphqlSubscriptions.subscribe('pairingCanceled', (result) => {
      pairingNotices.delete(result.deviceId)
      emitter.emit('PAIRING_CANCELED', { ...result, error: result.error ?? '' })
    }))
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (getCurrentMode() !== 'USE_DEVICE_THEME') return
      changeColor()
    })
    try {
      changeColor()
    } catch (ex) {
      console.error(ex)
    }
    if (__IS_TAURI__) {
      void Promise.all([import('@tauri-apps/api/event'), import('@/lib/chat/peer-cacher')]).then(async ([{ listen }, { peerCacher }]) => {
        const stop = await listen<PeerTransportSnapshot>('peerTransportsChanged', ({ payload }) => {
          if (!disposed) peerCacher.setCurrentTransports(payload)
        })
        if (disposed) stop()
        else stopSubscriptions.push(() => {
          stop()
          peerCacher.setCurrentTransports({ active: [] })
        })
      }).catch(console.error)
      void (async () => {
        const { Channel, invoke } = await import('@/lib/api/native-invoke')
        const apply = (ports: { httpPort: number; httpsPort: number }) => {
          setLocalServerPort(ports.httpPort)
          setLocalServerHttpsPort(ports.httpsPort)
          emitter.emit('refetch_app')
        }
        let ready = false
        const buffered: Array<{ httpPort: number; httpsPort: number }> = []
        const channel = new Channel<{ state: string; httpPort: number; httpsPort: number }>()
        channel.onmessage = (payload) => {
          if (payload.state !== 'started') return
          if (ready) apply(payload)
          else buffered.push(payload)
        }
        const id = await invoke<number>('native_register_http_status', { channel })
        const stop = () => { void invoke('native_unregister_http_status', { id }).catch(console.error) }
        if (disposed) { stop(); return }
        stopHttpStatus = stop
        const current = await readLocalServer()
        if (disposed) return
        apply(current)
        buffered.forEach(apply)
        ready = true
      })().catch(console.error)
      void import('@tauri-apps/api/event').then(({ listen }) => listen('prefsChanged', () => {
        prefsRefresh = prefsRefresh.then(async () => {
          if (!isLocalMode()) return
          await preloadPrefs()
          await applyAppearance()
        }).catch(console.error)
      })).then((stop) => { if (disposed) stop(); else stopPrefsChanges = stop }).catch(console.error)
      const local = isLocalMode() ? graphqlSubscriptions : new SubscriptionClient(openNative)
      stopSubscriptions.push(local.subscribe('peersChanged', preloadLoginPeers, undefined, preloadLoginPeers))
      if (local !== graphqlSubscriptions) {
        local.setOperations(subscriptionOperations)
        local.start()
        stopSubscriptions.push(() => local.stop())
      }
    }
    stopConnection = graphqlSubscriptions.onConnectionChange(status => {
      if (status !== true) emitter.emit('media_action_finished', null)
      if (status === false && connected.value === null) return
      connected.value = status
    })
  })

  onUnmounted(() => {
    disposed = true
    stopConnection?.()
    stopPrefsChanges?.()
    stopHttpStatus?.()
  })

  return { showDisconnectBanner, tapPhoneMessage, closeTapPhone }
}
