import { computed, effectScope, getCurrentInstance, onScopeDispose, reactive, ref, watch, type App } from 'vue'
import { useI18n } from 'vue-i18n'
import { showActionError } from '@/hooks/show-action-error'
import tapPhone from '@/plugins/tapphone'
import * as prefs from '@/lib/prefs/core'
import { openNative } from '@/lib/api/subscription-connection'
import { SubscriptionClient } from '@/lib/api/subscription-client'
import { accessUpdated, hardwareSessionChanged } from '@/lib/api/subscription-operations'
import { speakerCardState, type SpeakerOutput } from './speaker-state'
import { openSoundSettings, openCameraSettings, activateCamera, openDriverPackage, readInputStatus, type InputStatus, readSpeakerOutput, retainOfflineTargets, hardwareCandidates, loadHardwareTarget, readHardwareAccess, readHardwareSessions, readCameraControls, setCameraFacing, type CameraControls, startHardware, startStream, stopHardware, stopStream, type HardwareSession, type HardwareTarget, type HardwareType } from './hardware-sharing'

// One Vue app per WebView. A route can evict Home from KeepAlive while sharing.
const controllers = new WeakMap<App, ReturnType<typeof createHardwareSharing>>()

export function useHardwareSharing() {
  const app = getCurrentInstance()!.appContext.app
  const existing = controllers.get(app)
  if (existing) return existing
  const scope = effectScope(true)
  const controller = scope.run(createHardwareSharing)!
  controllers.set(app, controller)
  app.onUnmount(() => scope.stop())
  return controller
}

function createHardwareSharing() {
  const { t } = useI18n({ useScope: 'global' })
  let windowDisposed = false
  const live = ref(false)
  const loading = ref(false)
  const targets = ref<HardwareTarget[]>([])
  const output = ref<SpeakerOutput>()
  const source = ref<string>()
  const inputs = ref<InputStatus>()
  const hasSettings = computed(() => inputs.value?.routing === 'settings')
  const menu = ref(false)
  const help = ref(false)
  const candidates = computed(hardwareCandidates)
  const ready = reactive(new Set<string>())
  const subscriptions = new Map<string, ReturnType<typeof subscribe>>()
  const selectedDevices = ref(prefs.get<Partial<Record<Lowercase<HardwareType>, string>>>(prefs.hardwareDevicesKey, {}))
  const speaker = makeRow('SPEAKER')
  const microphone = makeRow('MICROPHONE')
  const camera = makeRow('CAMERA')
  const rows = [speaker, microphone, camera]
  const installed = computed(() => rows.filter(row => row.kind !== 'CAMERA' && (row.local === 'ready' || row.local === 'inUse')))
  const cameraSettingsNeeded = computed(() => camera.local === 'approval' || camera.local === 'notDetected')
  const compact = computed(() => !targets.value.length && !camera.setup && !cameraSettingsNeeded.value && !speaker.setup && !rows.some(row => row.updateAvailable || row.local === 'updating' || row.session || row.busy || row.error) && state.value !== 'unsupported' && state.value !== 'restore-output')
  type Row = ReturnType<typeof makeRow>

  function makeRow(kind: HardwareType) {
    const feature = `HARDWARE_${kind}` as const
    const key = kind.toLowerCase() as Lowercase<HardwareType>
    const devices = computed(() => targets.value.filter(peer => peer.app.capabilities.includes(feature)))
    const local = computed(() => {
      if (kind === 'CAMERA') return inputs.value?.camera
      if (kind === 'MICROPHONE') return inputs.value?.microphone
      return inputs.value?.speaker
    })
    const target = computed(() => devices.value.find(peer => peer.id === selectedDevices.value[key]))
    const id = computed({
      get: () => target.value?.id,
      set(value: string | undefined) {
        if (!value || value === selectedDevices.value[key]) return
        selectedDevices.value = { ...selectedDevices.value, [key]: value }
        void prefs.set(prefs.hardwareDevicesKey, selectedDevices.value)
      },
    })
    return reactive({
      kind, feature, label: `hardware_${key}`, id, target,
      allowed: computed(() => target.value?.app.access.includes(feature)),
      devices, local,
      updateAvailable: computed(() => kind === 'SPEAKER'
        ? inputs.value?.speakerUpdateAvailable
        : kind === 'MICROPHONE' && inputs.value?.microphoneUpdateAvailable),
      setup: computed(() => kind === 'CAMERA'
        ? !!local.value && ['enable', 'location', 'signature', 'failed'].includes(local.value)
        : local.value === 'missing' && (kind !== 'SPEAKER' || output.value === 'missing')),
      session: ref<HardwareSession>(), busy: false, error: '',
    })
  }

  const controls = ref<CameraControls>()
  watch([
    () => camera.id,
    () => camera.session?.status === 'ACTIVE' ? camera.session.id : undefined,
    () => camera.target?.offline,
  ], async ([peerId, id, offline], _, onCleanup) => {
    controls.value = undefined
    if (!peerId || !id || offline) return
    let stale = false
    onCleanup(() => { stale = true })
    try {
      const state = await readCameraControls(peerId, id)
      if (!stale) controls.value = state
    } catch (error) {
      if (!stale && live.value) camera.error = error instanceof Error ? error.message : t('hardware_camera_failed')
    }
  }, { immediate: true })

  const nextFacing = computed(() => {
    const lens = controls.value
    if (camera.session?.status !== 'ACTIVE' || !lens || camera.target?.offline) return
    return lens.availableFacings.find(facing => facing !== lens.facing)
  })

  async function flipCamera() {
    const session = camera.session
    const facing = nextFacing.value
    if (!camera.id || !session || !facing || camera.busy) return
    camera.busy = true
    camera.error = ''
    try {
      const peerId = camera.id
      const state = await setCameraFacing(peerId, session.id, facing)
      if (camera.id === peerId && camera.session?.id === session.id) controls.value = state
    } catch (error) {
      if (live.value && camera.session?.id === session.id) camera.error = error instanceof Error ? error.message : t('hardware_camera_failed')
    } finally {
      camera.busy = false
    }
  }

  const cameraGuide = computed(() => {
    if (camera.session) return ''
    switch (inputs.value?.camera) {
      case 'enable': return t('hardware_camera_setup')
      case 'notDetected': return t('hardware_camera_not_detected')
      case 'approval': return t('hardware_camera_approval')
      case 'location': return t('hardware_camera_location')
      case 'signature': return t('hardware_camera_signature')
      case 'failed': return t('hardware_camera_failed')
      case 'unavailable': return hasSettings.value ? t('hardware_camera_unavailable') : ''
      default: return ''
    }
  })

  const state = computed(() => {
    if (inputs.value?.routing === 'loopback' && speaker.session?.status === 'ACTIVE') return 'playing'
    return output.value && speakerCardState(output.value, speaker.session?.status)
  })
  function canConnect(row: Row) {
    return (row.local === 'ready' || row.local === 'installed' || row.local === 'inUse') && !row.busy && !!row.id && ready.has(row.id) && !row.session && !row.target?.offline && !!row.allowed &&
      (row.kind !== 'SPEAKER' || state.value === 'ready' || state.value === 'restore-output')
  }

  async function refreshOutput() {
    try {
      const result = await readSpeakerOutput()
      if (!live.value) return
      output.value = result.output
      source.value = result.source
    } catch {
      if (live.value && !output.value) speaker.error = t('hardware_output_check_failed')
    }
  }
  function canRemove(row: Row) {
    return !row.busy && !row.session && row.local === 'ready' && (row !== speaker || output.value !== 'selected')
  }

  const audioFailed = ref(false)
  watch(() => live.value && rows.some(row => row.local === 'updating'), (pending, _, cleanup) => {
    audioFailed.value = false
    if (!pending) return
    const timer = setTimeout(async () => {
      await Promise.all([refreshInputs(), refreshOutput()])
      if (live.value) audioFailed.value = rows.some(row => row.local === 'updating')
    }, 10000)
    cleanup(() => clearTimeout(timer))
  })

  let check = 0
  async function refreshInputs() {
    const current = ++check
    try {
      const result = await readInputStatus()
      if (!live.value || current !== check) return
      inputs.value = result
      if (result.camera === 'ready' && camera.error === t('hardware_camera_approval')) camera.error = ''
    } catch {
      if (live.value && current === check && !cameraSettingsNeeded.value) {
        inputs.value = undefined
        speaker.error = t('hardware_output_check_failed')
      }
    }
  }

  watch(() => live.value && cameraSettingsNeeded.value, (pending, _, cleanup) => {
    if (!pending) return
    let stopped = false
    let timer = setTimeout(poll, 1000)
    async function poll() {
      await refreshInputs()
      if (!stopped) timer = setTimeout(poll, 1000)
    }
    cleanup(() => {
      stopped = true
      clearTimeout(timer)
    })
  })

  async function setup(row: Row, uninstall: boolean) {
    menu.value = false
    if (uninstall) {
      await refreshInputs()
      if (!live.value || !canRemove(row)) return
    }
    row.busy = true
    row.error = ''
    try {
      if (row.kind === 'CAMERA') {
        await activateCamera(state => {
          if (!live.value) return
          row.busy = false
          if (!inputs.value) return
          check++
          inputs.value.camera = state
          row.error = ''
        })
        return
      }
      await openDriverPackage(row.kind, uninstall)
    } catch {
      row.error = t(row.kind === 'CAMERA' ? 'hardware_camera_failed' : 'hardware_installer_unavailable')
    }
    row.busy = false
  }
  async function openSettings(row: Row) {
    menu.value = false
    row.error = ''
    try {
      if (row === camera) await openCameraSettings()
      else await openSoundSettings(inputs.value?.routing)
    } catch {
      row.error = t(row === camera ? 'hardware_camera_approval' : 'hardware_open_sound_failed')
    }
  }

  watch([() => speaker.session, live], ([current, active], _, cleanup) => {
    if (!active || !current) return
    if (inputs.value?.routing === 'loopback' && current.status === 'ACTIVE') void refreshOutput()
    const timer = setInterval(() => void refreshOutput(), 1500)
    cleanup(() => clearInterval(timer))
  })

  type TargetCheck = { peer: ReturnType<typeof hardwareCandidates>[number], state: 'queued' | 'loading' | 'done' }
  const checks = new Map<string, TargetCheck>()
  let running = 0

  function updateTargets(id?: string, target?: HardwareTarget) {
    const known = new Map(targets.value.map(item => [item.id, item]))
    if (target) known.set(target.id, target)
    else if (id) {
      const previous = known.get(id)
      if (previous && rows.some(row => row.id === id && row.session)) previous.offline = true
      else known.delete(id)
    }
    const found = candidates.value.flatMap(peer => {
      const item = known.get(peer.id)
      return item ? [{ ...item, name: peer.name, deviceType: peer.deviceType }] : []
    })
    targets.value = retainOfflineTargets(found, targets.value)
  }

  function refreshTargets(force = true) {
    const online = new Set(candidates.value.map(peer => peer.id))
    for (const id of checks.keys()) if (!online.has(id)) checks.delete(id)
    for (const peer of candidates.value) {
      const check = checks.get(peer.id)
      const previous = check?.peer
      if (previous && (!force || check.state !== 'done') && peer.ip === previous.ip && peer.port === previous.port &&
        peer.token === previous.token && peer.publicKey === previous.publicKey) continue
      checks.set(peer.id, { peer, state: 'queued' })
    }
    updateTargets()
    runChecks()
  }

  function runChecks() {
    for (const check of checks.values()) {
      if (running >= 4) break
      if (check.state !== 'queued') continue
      check.state = 'loading'
      running++
      void checkTarget(check).finally(() => {
        running--
        if (live.value) runChecks()
      })
    }
    loading.value = Array.from(checks.values()).some(check => check.state !== 'done')
  }

  async function checkTarget(check: TargetCheck) {
    const { id } = check.peer
    let target: HardwareTarget | undefined
    try {
      target = await loadHardwareTarget(check.peer)
      check.state = 'done'
    } catch (error) {
      if (checks.get(id) === check) console.warn('Could not load hardware target', error)
    }
    if (checks.get(id) !== check) return
    if (check.state !== 'done') checks.delete(id)
    const selected = rows.find(row => row.id === id)?.target
    if (target && selected && !selected.offline) target.app.access = selected.app.access
    updateTargets(id, target)
  }

  watch(candidates, () => {
    if (live.value) refreshTargets(false)
  })

  // Keep session events flowing during navigation, including the start handshake.
  // Idle cards can still release subscriptions, scans and status polling.
  const listening = computed(() => live.value || rows.some(row => row.session || row.busy))

  function subscribe(peerId: string) {
    const client = new SubscriptionClient(callbacks => openNative(callbacks, { kind: 'PEER', peerId }), () => listening.value)
    client.setOperations([hardwareSessionChanged, accessUpdated])
    let disposed = false
    let sessions = new Map<HardwareType, HardwareSession | undefined>()
    const selected = () => rows.filter(row => row.id === peerId)
    let accessRead = 0
    const offConnection = client.onConnectionChange(connected => {
      if (!connected) {
        ready.delete(peerId)
        sessions = new Map()
        accessRead++
      }
    })
    async function refreshAccess() {
      const current = ++accessRead
      try {
        const access = await readHardwareAccess(peerId)
        if (disposed || current !== accessRead) return
        const target = targets.value.find(peer => peer.id === peerId)
        if (target) target.app.access = access
      } catch (error) {
        if (!disposed && current === accessRead) showActionError(error)
      }
    }
    const offAccess = client.subscribe('accessUpdated', () => {
      tapPhone('')
      return refreshAccess()
    }, undefined, refreshAccess)
    const off = client.subscribe('hardwareSessionChanged', (event: HardwareSession) => {
      if (disposed) return
      const row = selected().find(item => item.kind === event.type)
      if (event.status !== 'CLOSED') {
        sessions.set(event.type, event)
        if (row) row.session = event
      } else {
        const previous = sessions.get(event.type)
        if (!previous || previous.id === event.id) sessions.set(event.type, undefined)
        if (row?.session?.id !== event.id) return
        row.session = undefined
        void stopStream(row.kind).catch(() => { row.error = t('hardware_connect_failed') })
        if (event.closeReason === 'REVOKED' && row.target) {
          accessRead++
          row.target.app.access = row.target.app.access.filter(feature => feature !== row.feature)
        }
        if (row.kind === 'SPEAKER') void refreshOutput()
      }
    }, () => {
      ready.delete(peerId)
      if (!disposed) for (const row of selected()) row.error = t('hardware_connect_failed')
    }, async () => {
      const current = sessions = new Map<HardwareType, HardwareSession | undefined>()
      try {
        const snapshot = await readHardwareSessions(peerId)
        if (disposed || sessions !== current) return
        for (const session of snapshot) if (!sessions.has(session.type)) sessions.set(session.type, session)
        for (const row of selected()) row.session = sessions.get(row.kind)
        ready.add(peerId)
      } catch {
        if (!disposed) for (const row of selected()) row.error = t('hardware_connect_failed')
      }
    })
    client.start()
    function stop() {
      disposed = true
      ready.delete(peerId)
      offConnection()
      offAccess()
      off()
      client.stop()
    }
    return { stop, session: (kind: HardwareType) => sessions.get(kind) }
  }

  watch(() => listening.value ? rows.map(row => row.id) : [], (ids, previous) => {
    for (const [index, row] of rows.entries()) {
      if (previous?.[index] !== ids[index]) {
        const id = ids[index]
        row.session = id ? subscriptions.get(id)?.session(row.kind) : undefined
        row.error = ''
      }
    }
    for (const [id, subscription] of subscriptions) if (!ids.includes(id)) {
      subscription.stop()
      subscriptions.delete(id)
    }
    for (const id of ids) if (id && !subscriptions.has(id)) subscriptions.set(id, subscribe(id))
  }, { flush: 'sync' })

  async function connect(row: Row) {
    const id = row.id
    if (!id || !canConnect(row)) return
    row.busy = true
    row.error = ''
    let created: HardwareSession | undefined
    try {
      created = await startHardware(id, row.kind)
      if (windowDisposed || row.id !== id) {
        await stopHardware(id, created.id)
        return
      }
      if (row.session?.status !== 'ACTIVE') row.session = created
      await startStream(id, created.id, row.kind)
      if (row === microphone && inputs.value?.routing === 'loopback') await refreshInputs()
      if (row.kind === 'SPEAKER') await refreshOutput()
    } catch (cause) {
      if (created) {
        await stopHardware(id, created.id).catch(error => console.warn('Failed to stop hardware session', error))
        if (row.session?.id === created.id) row.session = undefined
      }
      if (windowDisposed || row.id !== id) return
      const error = cause instanceof Error ? cause.message : cause
      if (error === 'CAMERA_NOT_DETECTED' && inputs.value) {
        check++
        inputs.value.camera = 'notDetected'
      } else if (error === 'CAMERA_START_FAILED') {
        row.error = t('hardware_camera_start_failed')
      } else if (error === 'CABLE_UNAVAILABLE') {
        row.error = t('hardware_cable_conflict')
        void refreshInputs()
      } else if (error === 'MICROPHONE_OPEN_FAILED') {
        row.error = t('hardware_microphone_open_failed')
      } else {
        row.error = typeof error === 'string' ? error : t('hardware_connect_failed')
      }
      if (live.value) refreshTargets()
    } finally {
      row.busy = false
    }
  }

  async function disconnect(row: Row) {
    const current = row.session
    if (!row.id || !current) return
    row.busy = true
    row.error = ''
    try {
      await stopStream(row.kind)
      await stopHardware(row.id, current.id)
      if (row.session?.id === current.id) row.session = undefined
      void refreshInputs()
      if (row.kind === 'SPEAKER') await refreshOutput()
    } catch (cause) {
      if (live.value) row.error = cause instanceof Error ? cause.message : t('hardware_connect_failed')
    } finally {
      row.busy = false
    }
  }

  function focus() {
    void refreshInputs()
    void refreshOutput()
    refreshTargets()
  }
  function activate() {
    if (live.value) return
    live.value = true
    window.addEventListener('focus', focus)
    void refreshInputs()
    void refreshOutput()
    refreshTargets()
  }
  function leave() {
    if (!live.value) return
    menu.value = false
    help.value = false
    if (camera.setup && !camera.session) camera.busy = false
    live.value = false
    window.removeEventListener('focus', focus)
    checks.clear()
    loading.value = false
  }

  onScopeDispose(() => {
    windowDisposed = true
    leave()
    for (const subscription of subscriptions.values()) subscription.stop()
    subscriptions.clear()
  })

  return {
    inputs, menu, help, rows, hasSettings, installed, speaker, microphone, camera, compact,
    state, nextFacing, cameraSettingsNeeded, audioFailed, cameraGuide, source, loading, targets,
    refreshInputs, openSettings, canRemove, setup, flipCamera, disconnect, canConnect, connect, activate, leave
  }
}
