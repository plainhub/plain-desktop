import { invoke } from '@/lib/api/native-invoke'

export function installMacFocusRing() {
  const classes = document.documentElement.classList
  classes.add('mac-desktop')
  let generation = 0
  let timer: number | undefined

  function reset() {
    generation++
    window.clearTimeout(timer)
    classes.remove('voiceover-keyboard')
  }

  async function refresh(id: number) {
    const enabled = await invoke<boolean>('voice_over_enabled').catch(() => false)
    if (id !== generation) return
    classes.toggle('voiceover-keyboard', enabled)
    // Stop showing the ring if VoiceOver is switched off while focus stays put.
    if (enabled) timer = window.setTimeout(() => refresh(id), 1000)
  }

  window.addEventListener('pointerdown', reset, true)
  window.addEventListener('blur', reset)
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' && !event.key.startsWith('Arrow') && !['Home', 'End', 'Enter', 'Escape', ' '].includes(event.key)) return
    window.clearTimeout(timer)
    void refresh(++generation)
  }, true)
}
