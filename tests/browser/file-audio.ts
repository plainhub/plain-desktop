import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'
import { provideFileAudio } from '@/hooks/file-audio'
import { useFileOpen } from '@/hooks/file-open'
import FileItemLayout from '@/views/files/FileItemLayout.vue'
import tooltip from '@/plugins/tooltip'
import '@/styles/main.scss'

const rows = ref(['First.wav', 'Second.wav'].map(name => ({
  path: '/' + name, name, size: 16044, isDir: false, updatedAt: '2026-01-01T00:00:00Z',
})))
const compact = ref(false)
const wav = new ArrayBuffer(16044)
const header = new DataView(wav)
function label(offset: number, text: string) {
  new Uint8Array(wav, offset, text.length).set(new TextEncoder().encode(text))
}
label(0, 'RIFF'); header.setUint32(4, wav.byteLength - 8, true); label(8, 'WAVEfmt ')
header.setUint32(16, 16, true); header.setUint16(20, 1, true); header.setUint16(22, 1, true)
header.setUint32(24, 8000, true); header.setUint32(28, 16000, true)
header.setUint16(32, 2, true); header.setUint16(34, 16, true); label(36, 'data'); header.setUint32(40, 16000, true)
const url = URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }))
const app = createApp(defineComponent({
  setup() {
    const player = provideFileAudio(() => url)
    const unexpected = () => { throw new Error('Unexpected file action') }
    const { openFile } = useFileOpen({
      items: rows, getName: row => row.name, playAudio: player.play,
      viewMedia: unexpected, openBrowserFile: unexpected, download: unexpected,
    })
    return () => h('main', { class: 'main-files', style: { width: compact.value ? '320px' : '720px' } }, [
      h('audio', { ref: player.element, src: player.src.value || undefined, muted: true }),
      ...rows.value.map((item, index) => h(FileItemLayout, {
        item, index, selected: false, checked: false, isPhone: compact.value,
        onClick: () => openFile(item),
      })),
    ])
  },
}))
app.use(createI18n({ legacy: false, locale: 'en', missingWarn: false, fallbackWarn: false, messages: {} }))
app.use(tooltip).mount('#app')
const audio = document.querySelector('audio')!
const activeRow = () => document.querySelector<HTMLElement>('section:has(.file-audio-controls)')!
const buttons = () => activeRow().querySelectorAll('button')
function check(ok: boolean, message: string) { if (!ok) throw new Error(message) }
async function playing(click: () => void) {
  const started = new Promise(resolve => audio.addEventListener('playing', resolve, { once: true }))
  click()
  await started
  await nextTick()
}
async function verify() {
  await playing(() => document.querySelector('section')!.click())
  const controls = activeRow().querySelector('.file-audio-controls')!
  check(getComputedStyle(controls).backgroundColor === 'rgba(0, 0, 0, 0)', 'Playback controls must show the file row background')
  check(audio.duration === 1 && buttons().length === 1, 'Expected inline controls for the WAV')
  buttons()[0]!.click()
  await nextTick()
  check(audio.paused, 'Pause failed')
  const seek = activeRow().querySelector<HTMLInputElement>('input[type=range]')!
  seek.value = '.5'
  seek.dispatchEvent(new Event('change', { bubbles: true }))
  check(Math.abs(audio.currentTime - .5) < .02, 'Seeking failed')
  compact.value = true
  await nextTick()
  check(activeRow().matches('.list-item-phone') && activeRow().scrollWidth <= activeRow().clientWidth, 'Compact player overflow')
  await playing(() => document.querySelectorAll('section')[1]!.click())
  check(buttons().length === 1 && activeRow().innerText.includes('Second.wav'), 'Switching audio rows failed')
  check(document.querySelectorAll('.file-audio-controls').length === 1, 'Multiple active players')
  app.unmount()
  URL.revokeObjectURL(url)
}
Object.assign(window, { verifyFileAudio: verify })
