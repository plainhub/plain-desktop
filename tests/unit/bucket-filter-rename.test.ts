import RawDataPopup from '@/components/RawDataPopup.vue'
import { afterEach, expect, it, vi } from 'vitest'
import { h, ref } from 'vue'
import type { IBucket, Volume } from '@/lib/interfaces'
import { clientTemplate, renderView, nodes, click, fire, flush, content, type Node } from '../helpers/vue-node-renderer'

const state = vi.hoisted(() => ({
  modal: vi.fn(), fetch: vi.fn(), refetch: vi.fn(), view: vi.fn(), toast: vi.fn(),
  buckets: undefined as IBucket[] | undefined,
  volumes: [] as Pick<Volume, 'mountPoint' | 'name'>[],
}))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: true } }) }))
vi.mock('@/plugins/router', () => ({ default: { currentRoute: ref({ path: '/images', query: {} }) } }))
vi.mock('@/stores/main', () => ({ useMainStore: () => ({ bucketFilterCollapsed: {} }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({
  t: (key: string, values?: { drive: string }) => key === 'media_drive_root' ? `${values?.drive} 根目录` : key,
}) }))
vi.mock('@/hooks/files', async importOriginal => ({
  ...await importOriginal<typeof import('@/hooks/files')>(),
  useVolumes: () => ({ storageVolumes: ref(state.volumes) }),
}))
vi.mock('@/hooks/media', () => ({ useBuckets: () => ({ view: state.view }) }))
vi.mock('@/hooks/media-facets', () => ({
  useMediaFacets: () => {
    const buckets = ref(state.buckets ?? [{ id: '431', name: 'Photos', itemCount: 12, coverItems: [{ path: '/fixture/Photos/image.jpg' }] }])
    state.refetch.mockImplementation(async () => {
      buckets.value = [
        { id: 'other', name: 'Album', itemCount: 2, coverItems: [{ path: '/elsewhere/Album/another.jpg' }] },
        { id: '782', name: 'Album', itemCount: 12, coverItems: [{ path: '/fixture/Album/image.jpg' }] },
      ]
    })
    const library = { buckets, refresh: state.refetch }
    return { images: library, videos: library, audios: library, docs: library }
  },
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: state.fetch, GqlError: class extends Error {} }))
vi.mock('@/components/toaster', () => ({ default: state.toast }))
vi.mock('@/components/modal', () => ({ openModal: state.modal }))
vi.mock('@/components/EditValueModal.vue', () => ({ default: {} }))
vi.mock('@/components/BucketThumb.vue', () => ({
  default: { render(this: { $slots: { fallback?: () => ReturnType<typeof h>[] } }) { return h('img', this.$slots.fallback?.()) } },
}))
import BucketFilter from '@/components/BucketFilter.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import SidebarListItem from '@/components/SidebarListItem.vue'
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(BucketFilter, 'src/components/BucketFilter.vue')
clientTemplate(SidebarListItem, 'src/components/SidebarListItem.vue')

let unmount: (() => void) | undefined
afterEach(() => {
  unmount?.()
  state.buckets = undefined
  state.volumes = []
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function mountBuckets(type: string, selected: string) {
  const events = { addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('window', events)
  vi.stubGlobal('document', { ...events, getElementById: vi.fn(), dispatchEvent: vi.fn() })
  vi.stubGlobal('CustomEvent', class { constructor(public type: string, public detail: unknown) {} })
  const view = renderView(BucketFilter, { type, selected }, {
    SidebarListItem, VDropdown, VIconButton, VCircularProgress: { render: () => null },
    VDropdownMenu: { props: ['modelValue', 'anchor'], setup(props: any, { slots }: any) { return () => props.modelValue ? h('menu', slots.default?.()) : null } },
  }, element => Object.assign(element, { getBoundingClientRect: () => ({ width: 40, height: 40, bottom: 40, right: 40 }) }))
  unmount = view.unmount
  return view
}

it.each(['IMAGE', 'VIDEO', 'AUDIO'])('uses XS covers for %s sidebar folders', type => {
  const view = mountBuckets(type, '')
  expect(nodes(view.root).find(node => node.tag === 'img')?.props.size).toBe('XS')
})

it.each(['IMAGE', 'VIDEO', 'AUDIO'])('only overrides the fallback folder icon for the audio sidebar (%s)', type => {
  const view = mountBuckets(type, '')
  const outline = nodes(view.root).find(node => node.tag === 'i-material-symbols:folder-outline-rounded')
  expect(Boolean(outline)).toBe(type === 'AUDIO')
})

it.each([
  ['PlainBuild', 'PlainBuild (D:)'],
  ['', 'D: 根目录'],
  [undefined, 'D: 根目录'],
])('renders and filters the drive root with volume label %s', async (name, title) => {
  state.buckets = [{ id: 'D:', name: 'D:', itemCount: 1, coverItems: [{ path: 'D:\\image.jpg', updatedAt: '', thumbHash: null }] }]
  if (name !== undefined) state.volumes = [{ mountPoint: 'd:/', name }]
  const view = mountBuckets('IMAGE', 'D:')
  const elements = nodes(view.root)
  const row = elements.find(node => node.tag === 'li' && content(node).includes(title))!
  expect(row.props.class).toContain('active')
  expect(nodes(row).some(node => node.props['aria-label']?.startsWith('actions:'))).toBe(false)
  click(row)
  await flush()
  expect(state.view).toHaveBeenCalledWith(expect.anything(), 'D:')
  expect(state.modal).not.toHaveBeenCalled()
})

it('uses the mounted root title and still renames folders beneath that root', async () => {
  state.volumes = [{ mountPoint: '/mnt/media/', name: 'Archive' }]
  state.buckets = [
    { id: '/mnt/media', name: 'media', itemCount: 1, coverItems: [{ path: '/mnt/media/image.jpg', updatedAt: '', thumbHash: null }] },
    { id: '/mnt/media/Photos', name: 'Photos', itemCount: 1, coverItems: [{ path: '/mnt/media/Photos/image.jpg', updatedAt: '', thumbHash: null }] },
  ]
  const view = mountBuckets('IMAGE', '')
  expect(content(view.root)).toContain('Archive1')
  expect(nodes(view.root).some(node => node.props['aria-label'] === 'actions: Archive')).toBe(false)
  click(nodes(view.root).find(node => node.props['aria-label'] === 'actions: Photos')!)
  await flush()
  click(nodes(view.root).find(node => node.props.class === 'dropdown-item')!)
  expect(state.modal.mock.calls[0][1].getVariables('Album')).toEqual({ path: '/mnt/media/Photos', name: 'Album' })
})

it('keeps rename available for an ordinary Windows folder', async () => {
  state.volumes = [{ mountPoint: 'D:\\', name: 'PlainBuild' }]
  state.buckets = [{ id: 'D:/Photos', name: 'Photos', itemCount: 1, coverItems: [{ path: 'd:\\Photos\\image.jpg', updatedAt: '', thumbHash: null }] }]
  const view = mountBuckets('IMAGE', 'D:/Photos')
  click(nodes(view.root).find(node => node.props['aria-label'] === 'actions: Photos')!)
  await flush()
  click(nodes(view.root).find(node => node.props.class === 'dropdown-item')!)
  await flush()
  const options = state.modal.mock.calls[0][1]
  const variables = options.getVariables('Album')
  expect(variables).toEqual({ path: 'D:/Photos', name: 'Album' })
  state.fetch.mockResolvedValueOnce({ data: { renameFile: 'D:/Album' } })
  await options.mutation().mutate(variables)
  expect(state.fetch).toHaveBeenCalledWith(expect.stringContaining('renameFile'), variables, { dedupe: false })
})

async function openRename(type = 'IMAGE', selected = '431') {
  const view = mountBuckets(type, selected)
  expect(content(view.root)).toContain('Photos12')
  const button = nodes(view.root).find(node => node.props['aria-label'] === 'actions: Photos')
  expect(button, 'folder actions entry').toBeDefined()
  click(button!)
  await flush()
  expect(state.view).not.toHaveBeenCalled()
  click(nodes(view.root).find(node => node.props.class === 'dropdown-item')!)
  await flush()
  expect(nodes(view.root).filter(node => node.tag === 'menu')).toHaveLength(0)
  return state.modal.mock.calls[0][1]
}

it.each(['IMAGE', 'VIDEO', 'AUDIO', 'DOC'])('renames a real %s folder and follows the refreshed bucket ID only after success', async type => {
  const options = await openRename(type)
  expect(options).toMatchObject({ value: 'Photos', borderless: true })
  expect(options.getVariables('Album')).toEqual({ path: '/fixture/Photos', name: 'Album' })
  expect(options.validate('../Album')).toBe('invalid_file_path')
  expect(options.validate('..')).toBe('invalid_file_path')
  expect(options.validate('Album')).toBe('')
  const mutation = options.mutation()
  state.fetch.mockResolvedValueOnce({ data: { renameFile: '/fixture/Album' } })
  await mutation.mutate(options.getVariables('Album'))
  expect(state.fetch).toHaveBeenCalledWith(expect.stringContaining('renameFile'), { path: '/fixture/Photos', name: 'Album' }, { dedupe: false })
  expect(options.done('Album')).toBe(true)
  expect(state.refetch).toHaveBeenCalledTimes(1)
  await flush()
  expect(state.view).toHaveBeenCalledWith(expect.anything(), '782')
  expect(state.toast).not.toHaveBeenCalled()
})

it('keeps the current filter when renaming another folder', async () => {
  const options = await openRename('AUDIO', '/fixture/Other')
  const mutation = options.mutation()
  state.fetch.mockResolvedValueOnce({ data: { renameFile: '/fixture/Album' } })
  await mutation.mutate(options.getVariables('Album'))
  expect(options.done('Album')).toBe(true)
  expect(state.refetch).toHaveBeenCalledTimes(1)
  expect(state.view).not.toHaveBeenCalled()
})

it('leaves the modal and filter unchanged for a null result and permits a successful retry', async () => {
  const options = await openRename()
  const mutation = options.mutation()
  state.fetch.mockResolvedValueOnce({ data: { renameFile: null } })
  await mutation.mutate(options.getVariables('Taken'))
  expect(options.done('Taken')).toBe(false)
  expect(state.toast).toHaveBeenCalledWith('rename_failed', 'error')
  expect(state.refetch).not.toHaveBeenCalled()
  expect(state.view).not.toHaveBeenCalled()
  state.fetch.mockResolvedValueOnce({ data: { renameFile: '/fixture/Album' } })
  await mutation.mutate(options.getVariables('Album'))
  expect(options.done('Album')).toBe(true)
  expect(state.refetch).toHaveBeenCalledTimes(1)
})

it('does not report success or refresh after a rejected mutation', async () => {
  const options = await openRename()
  const mutation = options.mutation()
  const done = vi.fn()
  mutation.onDone(done)
  state.fetch.mockResolvedValueOnce({ errors: [{ message: 'Write refused' }] })
  await mutation.mutate(options.getVariables('Album'))
  expect(done).not.toHaveBeenCalled()
  expect(state.refetch).not.toHaveBeenCalled()
  expect(state.view).not.toHaveBeenCalled()
})


it('opens raw image bucket data from the thumbnail and selects the album from its name', async () => {
  const view = mountBuckets('IMAGE', '')
  const elements = nodes(view.root)
  function clickThrough(node: Node) {
    const event = { stopPropagation: vi.fn(), preventDefault: vi.fn() }
    for (let target: Node | undefined = node; target; target = target.parent) {
      fire(target, 'onClick', event)
      if (event.stopPropagation.mock.calls.length) break
    }
  }
  const thumbnail = elements.find(node => node.props['aria-label'] === 'session_management.view_raw: Photos')!
  expect(thumbnail.tag).toBe('button')
  expect(String(thumbnail.props.class).split(' ')).not.toContain('btn-icon')
  clickThrough(thumbnail)
  await flush()
  expect(JSON.parse(content(nodes(view.portal).find(node => node.tag === 'pre')!))).toEqual({
    id: '431', name: 'Photos', itemCount: 12, coverItems: [{ path: '/fixture/Photos/image.jpg' }],
  })
  expect(state.view).not.toHaveBeenCalled()
  clickThrough(elements.find(node => node.props.class === 'title')!)
  expect(state.view).toHaveBeenCalledWith(expect.anything(), '431')
})
