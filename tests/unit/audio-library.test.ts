import { afterEach, expect, it, vi } from 'vitest'
import { h, KeepAlive, ref } from 'vue'
import AudioPage from '@/views/audios/AudioPage.vue'
import AudioLibrary from '@/views/audios/AudioLibrary.vue'
import VListItem from '@/components/base/VListItem.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const request = vi.fn()
const play = vi.fn()
const push = vi.fn()
const query: Record<string, string> = {}
const listeners = new Map<string, (value: unknown) => void>()
vi.mock('vue-router', () => ({ useRoute: () => ({ query }), useRouter: () => ({ push }) }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'local', gqlFetchOp: (...args: unknown[]) => request(...args) }))
vi.mock('@/lib/api/subscription-client', () => ({
  graphqlSubscriptions: {
    subscribe: (key: string, cb: (value: unknown) => void) => { listeners.set(key, cb); return () => listeners.delete(key) },
    onConnectionChange: (cb: (value: unknown) => void) => { listeners.set('connection', cb); return () => listeners.delete('connection') },
  },
}))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ audioSortBy: 'TITLE_DESC' }) }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: {} }) }))
vi.mock('@/hooks/audio-player', () => ({ usePlayAudioCollection: () => ({ play, loading: false }) }))
vi.mock('@/lib/api/file', () => ({}))
vi.mock('@/components/files/FileThumb.vue', () => ({ default: () => null }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: (props: any) => h('div', props['placeholder-key'] || 'empty') }))
vi.mock('@/views/audios/AudiosView.vue', () => ({ default: { props: ['collectionQuery'], setup: (props: any) => () => h('div', props.collectionQuery ?? 'library') } }))

clientTemplate(AudioPage, 'src/views/audios/AudioPage.vue')
clientTemplate(AudioLibrary, 'src/views/audios/AudioLibrary.vue')
clientTemplate(VListItem, 'src/components/base/VListItem.vue')

function mount(library?: string, item?: string) {
  if (library) query.library = library
  if (item) query.item = item
  const active = ref(true)
  const Button = { render(this: any) { return h('button', this.$slots.default?.()) } }
  const view = renderView({ render: () => h(KeepAlive, {}, () => active.value ? h(AudioPage) : null) }, {}, {
    VListItem, VFilledButton: Button, VTextButton: Button, VIconButton: Button,
  })
  const button = (name: string) => nodes(view.root).find(el => el.tag === 'button' && (el.props['aria-label'] === name || content(el) === name))!
  return { ...view, active, button, text: () => content(view.root) }
}

afterEach(() => {
  delete query.library
  delete query.q
  delete query.item
  request.mockReset()
  vi.clearAllMocks()
  vi.useRealTimers()
  expect(listeners.size).toBe(0)
})

it.each(['', 'bucket_id:1', 'tag_id:2', 'trash:true'])('keeps the standard audio filter %s on the media list without collection queries', filter => {
  query.q = btoa(encodeURIComponent(filter))
  const view = mount()
  try {
    expect(view.text()).toBe('library')
    expect(request).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it('opens an artist independently of playback and uses one escaped exact query for tracks and shuffle', async () => {
  const name = 'Sky "Blue"'
  request.mockResolvedValue({ data: { audioArtists: [{ name, itemCount: 2, samplePath: '' }] } })
  const list = mount('artists')
  try {
    await flush()
    click(list.button(name))
    expect(push).toHaveBeenCalledWith({ path: '/audios', query: { library: 'artists', item: name } })
    expect(play).not.toHaveBeenCalled()
  } finally { list.unmount() }
  const view = mount('artists', name)
  try {
    const exact = String.raw`artist:=Sky\ \"Blue\"`
    expect(view.text()).toContain(exact)
    click(view.button('audio_shuffle'))
    expect(play).toHaveBeenCalledWith(exact, 'TITLE_DESC', true)
    expect(request).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('loads playlist membership across pages and plays the saved playlist by ID', async () => {
  const audioPlaylist = { name: 'Mix', itemCount: 501 }
  const items = Array.from({ length: 501 }, (_, i) => ({ mediaId: String(i + 1) }))
  request.mockResolvedValueOnce({ data: { audioPlaylist, items: items.slice(0, 500) } })
    .mockResolvedValueOnce({ data: { audioPlaylist, items: items.slice(500) } })
  const view = mount('playlists', 'p1')
  try {
    await flush()
    expect(request.mock.calls.map(c => c[2].offset)).toEqual([0, 500])
    expect(view.text()).toContain('ids:' + items.map(item => item.mediaId).join(','))
    click(view.button('play_all'))
    expect(play).toHaveBeenCalledWith('playlist_id:p1', 'TITLE_DESC', false)
  } finally { view.unmount() }
})

it.each([{ data: { audioPlaylist: { name: 'Empty', itemCount: 0 }, items: [] } }, { errors: [{ message: 'DENIED' }] }])('never expands empty or failed playlists to the entire library', async response => {
  request.mockResolvedValue(response)
  const view = mount('playlists', 'p1')
  try {
    await flush()
    expect(view.text()).toContain(response.errors ? 'DENIED' : 'empty')
    expect(view.text()).not.toContain('library')
    expect(view.button('play_all')).toBeUndefined()
  } finally { view.unmount() }
})

it('refreshes active collections on media updates and reconnect only and ignores late responses', async () => {
  vi.useFakeTimers()
  const result = (name: string) => ({ data: { audioPlaylists: [{ name, id: 'p1', itemCount: 1, coverCandidatePaths: [] }] } })
  let finish!: (value: unknown) => void
  request.mockResolvedValue(result('Mix'))
  const view = mount('playlists')
  try {
    await vi.advanceTimersByTimeAsync(60000)
    expect(request).toHaveBeenCalledTimes(1)
    click(view.button('play Mix'))
    expect(play).toHaveBeenCalledWith('playlist_id:p1', 'TITLE_DESC', false)
    listeners.get('mediaUpdated')!({ types: ['AUDIO'] })
    await vi.advanceTimersByTimeAsync(3000)
    expect(request).toHaveBeenCalledTimes(2)
    listeners.get('connection')!(false)
    listeners.get('connection')!(true)
    await flush()
    expect(request).toHaveBeenCalledTimes(3)
    request.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    listeners.get('accessUpdated')!(true)
    view.active.value = false
    await flush()
    expect(listeners.size).toBe(0)
    view.active.value = true
    await flush()
    finish(result('Old'))
    await flush()
    expect(view.text()).toContain('Mix')
    expect(view.text()).not.toContain('Old')
    expect(request).toHaveBeenCalledTimes(5)
  } finally { view.unmount() }
})
