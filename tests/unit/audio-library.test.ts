import { afterEach, expect, it, vi } from 'vitest'
import { h, inject, KeepAlive, ref } from 'vue'
import { removePlaylistTrackKey } from '@/views/audios/hooks/audio-library'
import emitter from '@/plugins/eventbus'
import AudioPlaylistModal from '@/views/audios/AudioPlaylistModal.vue'
import AudioPage from '@/views/audios/AudioPage.vue'
import AudioCollectionItem from '@/views/audios/AudioCollectionItem.vue'
import AudioLibrary from '@/views/audios/AudioLibrary.vue'
import defaultCover from '@/assets/audio-cover.svg'
import AudioCover from '@/components/audio/AudioCover.vue'
import FileThumb from '@/components/files/FileThumb.vue'
import VListItem from '@/components/base/VListItem.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const request = vi.fn()
const play = vi.fn()
const playRecent = vi.fn()
const single = vi.fn()
const failure = vi.fn()
const overview = { audioArtists: [], mediaPlayHistory: [], audioPlaylists: [] }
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
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: {}, urlTokenKey: new Uint8Array(32) }) }))
vi.mock('@/hooks/show-action-error', () => ({ showActionError: (e: unknown) => failure(e) }))
vi.mock('@/hooks/audio-player', async importOriginal => ({
  ...await importOriginal<typeof import('@/hooks/audio-player')>(),
  usePlayAudioCollection: () => ({ play, playRecent, loading: false }),
  usePlayAudio: () => ({ play: single }),
}))
vi.mock('@/lib/api/file', () => ({
  getFileId: (_key: Uint8Array, path: string) => path,
  getFileUrl: (id: string, query: string) => id + query,
}))
vi.mock('/ficons/default.svg', () => ({ default: '/ficons/default.svg' }))
vi.mock('/ficons/folder.svg', () => ({ default: '/ficons/folder.svg' }))
vi.mock('@/components/NoDataPlaceholder.vue', () => ({ default: (props: any) => h('div', props['placeholder-key'] || 'empty') }))
vi.mock('@/views/audios/AudiosView.vue', () => ({ default: { props: ['collectionQuery'], setup: (props: any) => {
  const remove = inject(removePlaylistTrackKey, undefined)
  return () => h('div', [props.collectionQuery ?? 'library', remove ? h('button', { onClick: () => remove('song') }, 'remove') : null])
} } }))

clientTemplate(AudioCover, 'src/components/audio/AudioCover.vue')
clientTemplate(FileThumb, 'src/components/files/FileThumb.vue')
clientTemplate(AudioPlaylistModal, 'src/views/audios/AudioPlaylistModal.vue')
clientTemplate(AudioPage, 'src/views/audios/AudioPage.vue')
clientTemplate(AudioCollectionItem, 'src/views/audios/AudioCollectionItem.vue')
clientTemplate(AudioLibrary, 'src/views/audios/AudioLibrary.vue')
clientTemplate(VListItem, 'src/components/base/VListItem.vue')

function mount(library?: string, item?: string) {
  if (library) query.library = library
  if (item) query.item = item
  const active = ref(true)
  const Button = { render(this: any) { return h('button', this.$slots.default?.()) } }
  const view = renderView({ render: () => h(KeepAlive, {}, () => active.value ? h(AudioPage) : null) }, {}, {
    VModal: { render(this: any) { return h('div', [this.$slots.headline(), this.$slots.content(), this.$slots.actions()]) } },
    VFilterChip: { render(this: any) { return h('button', this.$attrs.label) } },
    VTextField: { methods: { focus() {} }, props: ['modelValue'], emits: ['update:modelValue'], render(this: any) {
      return h('input', { onInput: (value: string) => this.$emit('update:modelValue', value) })
    } },
    VPagination: { render(this: any) { return h('button', { onClick: () => this.$attrs.go(2) }, 'page2') } },
    VCheckbox: Button,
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
  request.mockResolvedValue({ data: { ...overview, audioArtists: [{ name, itemCount: 2, samplePath: '' }] } })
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
    expect(view.button('remove')).toBeUndefined()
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
    expect(view.text()).toContain(response.errors ? 'DENIED' : 'no_data')
    expect(view.text()).not.toContain('library')
    expect(view.button('play_all')).toBeUndefined()
  } finally { view.unmount() }
})

it('refreshes active collections on media updates and reconnect only and ignores late responses', async () => {
  vi.useFakeTimers()
  const result = (name: string) => ({ data: { ...overview, audioPlaylists: [{ name, id: 'p1', itemCount: 1, coverCandidatePaths: [] }] } })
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

it('browses recent tracks and playlists under the same artist strip without fetching again', async () => {
  const tracks = ['z', 'a'].map(id => ({ media: { id, title: id, path: '/' + id, artist: 'Artist', durationMs: 60000 } }))
  request.mockResolvedValue({ data: {
    audioArtists: [{ name: 'Artist', samplePath: '/artist' }], mediaPlayHistory: tracks,
    audioPlaylists: [{ id: 'mix', name: 'Mix', itemCount: 0, coverCandidatePaths: [] }],
  } })
  const view = mount('artists')
  try {
    await flush()
    const covers = () => nodes(view.root).filter(el => el.tag === 'img')
    expect(covers().map(img => img.props.src)).toEqual(['/artist&size=SM', '/z&size=SM', '/a&size=SM'])
    fire(covers()[1]!, 'onError', {})
    await flush()
    expect(covers()[1]?.props.src).toBe(defaultCover)
    expect(view.text()).toContain('audio_discover')
    expect(request.mock.calls[0][1]).toContain('type:AUDIO play_count:>0')
    click(view.button('play_all'))
    expect(playRecent).toHaveBeenCalledWith(['z', 'a'])
    click(view.button('z'))
    expect(single).toHaveBeenCalledWith(expect.objectContaining({ mediaId: 'z' }))
    click(view.button('audio_playlists'))
    await flush()
    expect(view.button('play_all')).toBeUndefined()
    expect(covers().map(img => img.props.src)).toEqual(['/artist&size=SM', defaultCover])
    expect(view.button('Artist')).toBeDefined()
    click(view.button('Mix'))
    expect(push).toHaveBeenCalledWith({ path: '/audios', query: { library: 'playlists', item: 'mix' } })
    expect(request).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('creates a named playlist, keeping the form open on failure and ignoring blank submissions', async () => {
  request.mockResolvedValueOnce({ data: overview }).mockResolvedValueOnce({ errors: [{ message: 'DENIED' }] })
    .mockResolvedValueOnce({ data: { createAudioPlaylist: { id: 'new' } } })
  const view = mount('playlists')
  try {
    await flush()
    click(view.button('audio_new_playlist'))
    await flush()
    const input = nodes(view.root).find(el => el.tag === 'input')!
    fire(input, 'onInput', '  ')
    click(view.button('create'))
    expect(request).toHaveBeenCalledTimes(1)
    fire(input, 'onInput', '  Mix  ')
    click(view.button('create'))
    await flush()
    expect(failure).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()
    click(view.button('create'))
    await flush()
    expect(request.mock.calls[2][2]).toEqual({ name: 'Mix' })
    expect(push).toHaveBeenCalledWith({ path: '/audios', query: { library: 'playlists', item: 'new' } })
    expect(play).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it('adds only new selections to the saved playlist and reloads membership without touching playback', async () => {
  const audioPlaylist = { name: 'Mix', itemCount: 1 }
  const items = ['a', 'b', 'c'].map(id => ({ id, title: id, artist: 'Artist' }))
  request.mockResolvedValueOnce({ data: { audioPlaylist, items: [{ mediaId: 'a' }] } })
    .mockResolvedValueOnce({ data: { items: items.slice(0, 2), total: 51 } })
    .mockResolvedValueOnce({ data: { items: items.slice(2), total: 51 } })
    .mockResolvedValueOnce({ data: { addAudioPlaylistItems: true } })
    .mockResolvedValueOnce({ data: { audioPlaylist: { ...audioPlaylist, itemCount: 3 }, items: items.map(({ id }) => ({ mediaId: id })) } })
  const view = mount('playlists', 'mix')
  try {
    await flush()
    click(view.button('audio_add_tracks'))
    await flush()
    for (const row of nodes(view.root).filter(el => el.tag === 'li')) click(row)
    click(view.button('page2'))
    await flush()
    expect(request.mock.calls[2][2].offset).toBe(50)
    click(nodes(view.root).find(el => el.tag === 'li')!)
    click(view.button('add'))
    await flush()
    expect(request.mock.calls[3][2]).toEqual({ id: 'mix', query: 'ids:=b,c' })
    expect(view.text()).toContain('ids:a,b,c')
    expect(play).not.toHaveBeenCalled()
  } finally { view.unmount() }
})

it('refreshes recent playback only while Discover is active', async () => {
  request.mockResolvedValueOnce({ data: overview }).mockResolvedValue({ data: { ...overview,
    mediaPlayHistory: [{ media: { id: 'one', title: 'Playing', artist: '', path: '/one', durationMs: 1000 } }],
  } })
  const view = mount('artists')
  try {
    await flush()
    emitter.emit('audio_history_changed')
    await flush()
    expect(view.text()).toContain('Playing')
    view.active.value = false
    await flush()
    emitter.emit('audio_history_changed')
    expect(request).toHaveBeenCalledTimes(2)
    view.active.value = true
    await flush()
    emitter.emit('audio_history_changed')
    expect(request).toHaveBeenCalledTimes(4)
  } finally { view.unmount() }
})

it('keeps artist navigation in the header and removes hover titles and artist quick play', async () => {
  request.mockResolvedValue({ data: { ...overview, audioArtists: [{ name: 'Fixture', samplePath: '' }],
    audioPlaylists: [{ id: 'mix', name: 'Mix', itemCount: 2, coverCandidatePaths: [] }] } })
  const view = mount('playlists')
  try {
    await flush()
    expect(view.button('Fixture').props.title).toBeUndefined()
    expect(view.button('play Fixture')).toBeUndefined()
    const bar = nodes(view.root).find(el => el.props.class === 'top-app-bar')!
    expect(nodes(bar)).toContain(view.button('audio_previous_artists'))
    expect(nodes(bar)).toContain(view.button('audio_next_artists'))
    const list = nodes(view.root).find(el => el.tag === 'ul')!
    expect(nodes(list).filter(el => el.props.title)).toHaveLength(0)
    expect(view.button('play Mix')).toBeDefined()
  } finally { view.unmount() }
})

it('renders recent title, artist and duration without browser hover titles', async () => {
  request.mockResolvedValue({ data: { ...overview, mediaPlayHistory: [
    { media: { id: '1', title: 'Fixture', artist: 'Singer', durationMs: 62000, path: '' } },
  ] } })
  const view = mount('artists')
  try {
    await flush()
    const list = nodes(view.root).find(el => el.tag === 'ul')!
    expect(content(list)).toContain('FixtureSinger')
    expect(nodes(list).filter(el => el.props.title)).toHaveLength(0)
  } finally { view.unmount() }
})

it('removes only the chosen member of a saved playlist and preserves the queue on failure and retry', async () => {
  const membership = (ids: string[]) => ({ data: { audioPlaylist: { name: 'Mix', itemCount: ids.length }, items: ids.map(mediaId => ({ mediaId })) } })
  request.mockResolvedValueOnce(membership(['song']))
    .mockResolvedValueOnce({ errors: [{ message: 'DENIED' }] })
    .mockResolvedValueOnce({ data: { removeAudioPlaylistItems: { affectedCount: 1 } } })
    .mockResolvedValueOnce(membership([]))
  const view = mount('playlists', 'mix')
  try {
    await flush()
    click(view.button('remove'))
    await flush()
    expect(failure).toHaveBeenCalledOnce()
    expect(view.text()).toContain('ids:song')
    click(view.button('remove'))
    await flush()
    expect(request.mock.calls.map(call => call[0])).toEqual([
      'audioPlaylistMembersGQL', 'removeAudioPlaylistItemsGQL', 'removeAudioPlaylistItemsGQL', 'audioPlaylistMembersGQL',
    ])
    expect(request.mock.calls[2][2]).toEqual({ id: 'mix', query: 'ids:=song' })
    expect(view.text()).toContain('no_data')
    expect(view.button('play_all')).toBeUndefined()
    expect(play).not.toHaveBeenCalled()
  } finally { view.unmount() }
})
