import { readFileSync } from 'node:fs'
import { compileStyle, parse } from '@vue/compiler-sfc'
import defaultCover from '@/assets/audio-cover.svg'
import { h, reactive, ref } from 'vue'
import { expect, it, vi } from 'vitest'
import AudioCover from '@/components/audio/AudioCover.vue'
import FileThumb from '@/components/files/FileThumb.vue'
import AudioPlayer from '@/components/AudioPlayer.vue'
import AudioTimeline from '@/components/AudioTimeline.vue'
import AudioLyrics from '@/components/audio/AudioLyrics.vue'
import AudioQueue from '@/components/audio/AudioQueue.vue'
import VListItem from '@/components/base/VListItem.vue'
import { lyricLines } from '@/hooks/audio-lyrics'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const state = reactive({ quick: '', context: 'a' })
const playback = ref({ path: '/first.wav', mediaId: '1' })
const fetchLyrics = vi.fn()
const tracks = ref(['first', 'second'].map((title, index) => ({
  path: '/' + title + '.wav', mediaId: String(index + 1), title, artist: 'Test', durationMs: 62000,
})))
const player = { element: ref(), src: ref('direct.wav'), path: ref(''), name: ref(''), duration: ref(62), position: ref(0), paused: ref(true), seek: vi.fn() }
const queue = {
  playlistAudios: tracks, current: ref(tracks.value[0]), queueTotal: ref(2), queueLoading: ref(false),
  src: ref('test.wav'), mode: ref('REPEAT'), togglePlayback: vi.fn(), playNext: vi.fn(), playPrev: vi.fn(),
  playItem: vi.fn(), clearPlaylist: vi.fn(), deleteItem: vi.fn(), changeMode: vi.fn(),
}
vi.mock('@/hooks/file-audio', () => ({ useFileAudio: () => player }))
vi.mock('@/hooks/audio-player', () => ({ useAudioPlaylist: () => queue }))
vi.mock('@/hooks/audio-playlist-store', () => ({ get audioPlayback() { return playback } }))
vi.mock('@/stores/main', () => ({ useMainStore: () => state }))
const temp = reactive<{ urlTokenKey: Uint8Array | null }>({ urlTokenKey: null })
vi.mock('@/stores/temp', () => ({ useTempStore: () => temp }))
vi.mock('@/lib/api/query', () => ({ audioLyricsByPathGQL: 'lyrics' }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => state.context, gqlFetchOp: (...args: unknown[]) => fetchLyrics(...args) }))
vi.mock('@/lib/api/file', () => ({
  getFileId: (key: Uint8Array | null, path: string, id: string) => key ? id + path : '',
  getFileUrl: (id: string, query: string) => id + query,
}))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
vi.mock('@/components/VolumeButton.vue', () => ({ default: () => null }))

clientTemplate(AudioCover, 'src/components/audio/AudioCover.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(AudioPlayer, 'src/components/AudioPlayer.vue')
clientTemplate(AudioLyrics, 'src/components/audio/AudioLyrics.vue')
clientTemplate(AudioQueue, 'src/components/audio/AudioQueue.vue')
clientTemplate(AudioTimeline, 'src/components/AudioTimeline.vue')
clientTemplate(VListItem, 'src/components/base/VListItem.vue')

it('formats repeated timestamps, fractions and offsets in playback order, keeping plain lyrics untimed', () => {
  expect(lyricLines('[ar:Artist]\r\n[00:03.5][00:01.250] A\n[offset:+250]\n[00:02]B')).toEqual([
    { time: 1, text: 'A' }, { time: 1.75, text: 'B' }, { time: 3.25, text: 'A' },
  ])
  expect(lyricLines('One\nTwo')).toEqual([{ time: null, text: 'One' }, { time: null, text: 'Two' }])
  expect(lyricLines('[ti:Title]\n')).toEqual([])
})

it('keeps one media element and the queue while syncing only the active sidebar and track', async () => {
  const Button = { render(this: any) { return h('button', this.$slots.default?.()) } }
  const view = renderView(AudioPlayer, {}, { VListItem, VOutlinedButton: Button, VTextButton: Button, VIconButton: Button })
  const all = () => nodes(view.root)
  const byLabel = (name: string) => all().find(el => el.props['aria-label'] === name)!
  const byClass = (name: string) => all().find(el => el.props.class === name)!
  const audio = all().find(el => el.tag === 'audio')!
  try {
    expect(fetchLyrics).not.toHaveBeenCalled()
    fetchLyrics.mockResolvedValueOnce({ data: { audioLyricsByPath: '[00:01]One\n[00:02]Two\n[00:03]Three' } })
    state.quick = 'audio'
    await flush()
    expect(fetchLyrics).toHaveBeenCalledWith('audioLyricsByPathGQL', 'lyrics', { path: '/first.wav' })
    const cover = all().find(el => el.tag === 'img')!
    expect(cover.parent?.props.class).toContain('image-container')
    expect(cover.props.src).toBe(defaultCover)
    temp.urlTokenKey = new Uint8Array(32)
    await flush()
    expect(all().find(el => el.tag === 'img')?.props.src).toBe('1/first.wav&size=SM')
    expect.soft(content(byClass('now-playing'))).not.toContain('One')
    const toolbar = byClass('top-app-bar')
    expect(content(toolbar)).toBe('')
    expect(byLabel('close').parent).toBe(toolbar)
    expect(byLabel('show_more').parent).toBe(toolbar)
    const play = byLabel('play')
    expect(play.props.class).toBe('btn-icon play')
    const filename = 'src/components/AudioPlayer.vue'
    const style = parse(readFileSync(new URL('../../' + filename, import.meta.url), 'utf8')).descriptor.styles[0]!
    const { code, errors } = compileStyle({ filename, source: style.content, scoped: true, id: 'data-v-player', preprocessLang: 'scss' })
    expect(errors).toEqual([])
    expect(code).toMatch(/\.controls button\.btn-icon\.play\[data-v-player\]\s*\{[^}]*background: var\(--md-sys-color-primary\);[^}]*color: var\(--md-sys-color-on-primary\)/)
    expect.soft(code).toMatch(/\.now-playing\[data-v-player\]\s*\{[^}]*padding: 16px;/)
    expect(code).toMatch(/\.timeline\[data-v-player\]\s*\{[^}]*margin-block: 8px;/)
    expect(byClass('timeline compact')).toBeDefined()
    const header = byClass('track-info')
    expect(content(header)).toContain('Test')
    expect(byLabel('lyrics').parent).toBe(header)
    expect(nodes(byLabel('lyrics')).some(el => el.tag === 'i-material-symbols:lyrics-outline-rounded')).toBe(true)
    queue.current.value = { ...tracks.value[1]!, artist: '' }
    await flush()
    expect(content(byClass('track-info'))).toBe('second')
    expect(byClass('track-info')).toBe(header)
    expect.soft(code).toMatch(/\.track-info\[data-v-player\]\s*\{[^}]*height: 40px;/)
    expect.soft(code).not.toContain('grid-template-rows: 40px 20px')
    expect.soft(code).toMatch(/\.tabs\[data-v-player\]\s*\{[^}]*padding: 8px 16px;[^}]*padding-inline-start: 8px;[^}]*gap: 8px;/)
    click(play)
    expect(queue.togglePlayback).toHaveBeenCalledOnce()
    click(byLabel('show_more'))
    await flush()
    expect(audio.style.display).not.toBe('none')
    expect(byClass('timeline')).toBe(audio)
    expect(byClass('timeline compact')).toBeUndefined()
    click(byLabel('show_more'))
    await flush()
    expect(all().filter(el => el.tag === 'audio')).toEqual([audio])
    fire(byLabel('duration'), 'onChange', { target: { valueAsNumber: 7 } })
    expect(player.seek).toHaveBeenCalledWith(7)
    click(all().filter(el => el.tag === 'li')[1]!)
    expect(queue.playItem).toHaveBeenCalledWith(tracks.value[1])
    click(byLabel('remove_from_playlist'))
    expect(queue.deleteItem).toHaveBeenCalledWith(tracks.value[0])
    click(byLabel('clear_list'))
    expect(queue.clearPlaylist).toHaveBeenCalledOnce()
    player.position.value = 2
    await flush()
    expect.soft(content(byClass('now-playing'))).not.toContain('Two')
    click(byLabel('lyrics'))
    await flush()
    expect(content(all().find(el => el.props['aria-current'])!)).toBe('Two')
    const lyricStyle = parse(readFileSync(new URL('../../src/components/audio/AudioLyrics.vue', import.meta.url), 'utf8')).descriptor.styles[0]!
    expect(lyricStyle.content).toMatch(/\.line\[aria-current=true\]\s*\{[^}]*font-size: 1\.5rem;/)
    click(all().find(el => el.text === 'Three')!)
    expect(player.seek).toHaveBeenLastCalledWith(3)
    expect(fetchLyrics).toHaveBeenCalledOnce()

    const old = Promise.withResolvers<unknown>()
    fetchLyrics.mockReturnValueOnce(old.promise)
    playback.value.path = '/second.wav'
    await flush()
    expect(content(byClass('lyrics'))).toContain('loading')
    expect.soft(byLabel('playlist')).toBeUndefined()
    state.quick = ''
    await flush()
    playback.value.path = '/third.wav'
    await flush()
    expect(fetchLyrics).toHaveBeenCalledTimes(2)
    fetchLyrics.mockResolvedValueOnce({ data: { audioLyricsByPath: 'Plain' } })
    state.quick = 'audio'
    await flush()
    old.resolve({ data: { audioLyricsByPath: 'Late' } })
    await flush()
    expect(content(byClass('lyrics'))).toBe('Plain')
    expect(byLabel('playlist').parent).toBe(header)
    expect(byClass('line').tag).toBe('div')
    fetchLyrics.mockResolvedValueOnce({ data: { audioLyricsByPath: null } })
    state.context = 'b'
    await flush()
    expect(content(byClass('lyrics'))).toContain('no_lyrics')
    expect.soft(byLabel('playlist')).toBeUndefined()
    expect(byClass('track-info')).toBe(header)
    fetchLyrics.mockRejectedValueOnce(new Error('Offline'))
    player.path.value = '/direct.wav'
    await flush()
    expect(content(byClass('lyrics'))).toContain('load_failed')
    expect.soft(byLabel('playlist')).toBeUndefined()
    expect(fetchLyrics).toHaveBeenCalledTimes(5)
  } finally {
    view.unmount()
  }
})

it.each([0, 4])('keeps drag positions aligned across a %ipx queue gap', async gap => {
  const items = Array.from({ length: 5 }, (_, i) => ({ mediaId: String(i), path: '/' + i, title: String(i), durationMs: 1000 }))
  const onReorder = vi.fn()
  const view = renderView(AudioQueue, { items, current: items[0], total: items.length, loading: false, onReorder }, { VListItem, VOutlinedButton: () => null })
  const rows = nodes(view.root).filter(el => el.tag === 'li')
  const list = nodes(view.root).find(el => el.tag === 'ul')!
  Object.assign(list, { querySelectorAll: () => rows, getBoundingClientRect: () => ({ top: 0, bottom: 300 - gap }) })
  rows.forEach(row => Object.assign(row, { offsetHeight: 60 - gap }))
  vi.stubGlobal('getComputedStyle', () => ({ rowGap: gap + 'px' }))
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('document', Object.assign(new EventTarget(), { body: { style: {} } }))
  try {
    fire(rows[0]!, 'onPointerdown', { pointerType: 'mouse', button: 0, clientY: 20 })
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientY: 205 }))
    await flush()
    expect(rows[1]!.props.style.transform).toBe('translateY(-60px)')
    window.dispatchEvent(new Event('pointerup'))
    expect(onReorder).toHaveBeenCalledWith([items[1], items[2], items[3], items[0], items[4]])
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
