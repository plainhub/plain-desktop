import { expect, it, vi } from 'vitest'
import { h, KeepAlive, provide, ref } from 'vue'
import { click, clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import AppFilesView from '@/views/app-files/AppFilesView.vue'
import AppFileItem from '@/views/app-files/AppFileItem.vue'
import AudioTimeline from '@/components/AudioTimeline.vue'
import FileAudioControls from '@/components/FileAudioControls.vue'
import { provideFileAudio } from '@/hooks/file-audio'

vi.mock('@/components/FieldId.vue', () => ({ default: () => null }))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: ref(null) }) }))
vi.mock('pinia', () => ({ storeToRefs: (value: unknown) => value }))
vi.mock('@/hooks/files', () => ({ useDownload: () => ({}), useDownloadItems: () => ({}) }))
vi.mock('@/hooks/open-media', () => ({ useOpenMedia: () => ({ open: () => { throw new Error('Unexpected lightbox') } }) }))
vi.mock('@/lib/api/query', () => ({
  appFilesGQL: 'files',
  initLazyQuery: ({ handle }: any) => ({
    loading: ref(false),
    fetch: () => handle({ appFiles: [{ id: 'fixture', fileName: 'sample.WAV', size: 32, updatedAt: '2026-01-01' }], appFileCount: 1 }, ''),
  }),
}))

clientTemplate(AppFilesView, 'src/views/app-files/AppFilesView.vue')
clientTemplate(AppFileItem, 'src/views/app-files/AppFileItem.vue')
clientTemplate(AudioTimeline, 'src/components/AudioTimeline.vue')
clientTemplate(FileAudioControls, 'src/components/FileAudioControls.vue')

it('uses the same fid for opening an App file and showing its inline controls', async () => {
  vi.stubGlobal('IntersectionObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('window', { getSelection: () => null })
  vi.stubGlobal('__IS_TAURI__', false)
  vi.stubGlobal('localStorage', { getItem: () => null })
  const resolve = vi.fn(() => '/fixture.wav')
  const stub = { render: () => h('span') }
  const view = renderView({ setup() {
    const player = provideFileAudio(resolve, vi.fn())
    provide('compactLayout', ref(false))
    return () => h('main', [h('audio', { ref: player.element }), h(KeepAlive, null, () => h(AppFilesView))])
  } }, {}, {
    FileThumb: stub, NoDataPlaceholder: stub, VCheckbox: stub, DownloadButton: stub, VIconButton: { render: () => h('button') }, FieldId: stub, FileAudioControls,
  }, element => {
    if (element.tag === 'audio') Object.assign(element, { play: vi.fn(), pause: vi.fn(), removeEventListener: vi.fn() })
  })
  try {
    await flush()
    click(nodes(view.root).find(node => String(node.props.class).split(' ').includes('file-item'))!)
    await flush()
    expect(resolve).toHaveBeenCalledWith('fid:fixture.wav', 32, expect.anything())
    const controls = nodes(view.root).find(node => node.props.class === 'file-audio-controls')!
    expect(nodes(controls).filter(node => node.tag === 'button').map(node => node.props['aria-label'])).toEqual(['play'])
  } finally {
    view.unmount()
    vi.unstubAllGlobals()
  }
})
