import { inject, nextTick, onScopeDispose, provide, ref, shallowRef, watch, type InjectionKey } from 'vue'
import { createNativeResourceOwner, type NativeResourceOwner } from '@/hooks/native-resource-url'
import emitter from '@/plugins/eventbus'

const key: InjectionKey<ReturnType<typeof provideFileAudio>> = Symbol('file audio')

export function provideFileAudio(
  resolve: (path: string, size: number, owner: NativeResourceOwner) => string | Promise<string>,
  select?: (path: string) => void,
) {
  const element = shallowRef<HTMLAudioElement>()
  const path = ref('')
  const name = ref('')
  const src = ref('')
  const position = ref(0)
  const duration = ref(0)
  const paused = ref(true)
  let owner: NativeResourceOwner | undefined

  function reset() {
    if (!owner) return
    element.value?.pause()
    void owner.dispose()
    owner = undefined
    path.value = name.value = src.value = ''
    position.value = duration.value = 0
    paused.value = true
  }

  function report(error: unknown) {
    emitter.emit('toast', error instanceof Error ? error.message : String(error))
  }

  async function toggle() {
    const audio = element.value
    if (!audio || !src.value) return
    if (audio.paused) {
      const track = owner
      try { await audio.play() } catch (error) { if (track === owner) report(error) }
    } else audio.pause()
  }

  async function play(file: { path: string; name: string; size: number }) {
    if (path.value === file.path) return toggle()
    reset()
    element.value?.pause()
    select?.(file.path)
    const track = owner = createNativeResourceOwner()
    path.value = file.path
    name.value = file.name
    try {
      const url = await resolve(file.path, file.size, track)
      if (owner !== track) return
      if (!url) throw new Error('Audio source is unavailable')
      src.value = url
      await nextTick()
      if (owner === track) await element.value!.play()
    } catch (error) {
      if (owner === track) { reset(); report(error) }
    }
  }

  watch(element, (audio, _, cleanup) => {
    if (!audio) return
    const update = () => {
      if (!path.value) return
      position.value = audio.currentTime
      duration.value = Number.isFinite(audio.duration) ? audio.duration : 0
      paused.value = audio.paused
    }
    const events = ['play', 'pause', 'timeupdate', 'durationchange', 'ended']
    for (const event of events) audio.addEventListener(event, update)
    cleanup(() => { for (const event of events) audio.removeEventListener(event, update) })
  })
  function seek(seconds: number) {
    if (element.value && duration.value) element.value.currentTime = seconds
  }
  onScopeDispose(reset)
  const player = { element, path, name, src, paused, position, duration, play, toggle, seek, reset }
  provide(key, player)
  return player
}

export function useFileAudio() { return inject(key)! }
