import { beforeEach, expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import LightboxMoveToFolders from '@/components/lightbox/LightboxMoveToFolders.vue'
import LightboxFileInfoItem from '@/components/lightbox/LightboxFileInfoItem.vue'
import emitter from '@/plugins/eventbus'
import { gqlFetch } from '@/lib/api/gql-client'
import { readFileSync } from 'node:fs'

const actions = vi.hoisted(() => ({ move: vi.fn(), record: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/media', () => ({ useMoveItems: () => ({ moveItems: () => 'ids:photo', doMoveItems: actions.move }) }))
vi.mock('@/hooks/organize-undo', () => ({ useOrganizeUndo: () => ({ record: actions.record }) }))
vi.mock('@/lib/api/query', () => ({
  mediaBucketsGQL: 'buckets',
  imagesGQL: 'query images',

  initQuery: ({ handle }: any) => {
    handle({ mediaBuckets: [
      { id: 'current', name: 'Source', coverItems: [{ path: 'd:/photos/cover.jpg' }] },
      { id: 'target', name: 'Target', coverItems: [{ path: 'E:\\Trips\\cover.jpg' }] },
      { id: 'downloads-a', name: 'Downloads', coverItems: [{ path: '/storage/emulated/0/Download/a.jpg' }] },
      { id: 'downloads-b', name: 'Downloads', coverItems: [{ path: '/storage/1234-5678/Download/b.jpg' }] },
      ...Array.from({ length: 8 }, (_, i) => ({
        id: 'folder-' + i, name: 'Folder ' + i, coverItems: [{ path: '/fixtures/' + i + '/cover.jpg' }],
      })),
    ] }, '')
    return { refetch: vi.fn() }
  },
}))
vi.mock('@/components/BucketThumb.vue', () => ({ default: { render: () => null } }))
clientTemplate(LightboxMoveToFolders, 'src/components/lightbox/LightboxMoveToFolders.vue')
clientTemplate(LightboxFileInfoItem, 'src/components/lightbox/LightboxFileInfoItem.vue')

// Opened from the Files page: the item has no bucketId, so the current folder is found by path.
const current = { path: 'D:\\Photos\\photo.jpg', data: { id: 'photo' }, type: 'IMAGE' }
const currentWithBucket = { path: 'D:\\Photos\\photo.jpg', data: { id: 'photo', bucketId: 'current' }, type: 'IMAGE' }

beforeEach(() => {
  vi.mocked(gqlFetch).mockReset()
  vi.mocked(gqlFetch).mockResolvedValue({ data: { images: [{ id: 'photo', path: 'E:\\Trips\\photo.jpg', bucketId: 'target' }] } } as any)
  actions.move.mockReset()
  actions.record.mockReset()
  actions.move.mockImplementation(async (destDir: string) => {
    emitter.emit('media_items_actioned', { type: 'IMAGE', action: 'move', query: 'ids:photo' } as any)
    return { data: { moveMediaItems: destDir } }
  })
})

const folderName = (node: any) => content(node).trim()

async function openFolders(props: Record<string, unknown>) {
  const view = renderView(LightboxMoveToFolders, props)
  click(nodes(view.root).find(node => node.tag === 'button' && content(node).trim() === 'move_to_folder')!)
  await flush()
  const folders = () => nodes(view.root).filter(node => node.tag === 'li')
  const folder = (name: string) => folders().find(node => folderName(node) === name)!
  return { view, folders, folder }
}

const selected = (view: { root: any }) => nodes(view.root).filter(node => node.tag === 'li' && node.props['aria-current'] === 'true')

it('starts collapsed, keeps the current folder visible and selected, and moves to the selected Windows directory', async () => {
  const view = renderView(LightboxMoveToFolders, { current })
  const folders = () => nodes(view.root).filter(node => node.tag === 'li')
  const toggle = () => nodes(view.root).find(node => node.tag === 'button' && content(node).trim() === 'move_to_folder')!
  try {
    expect(folders()).toHaveLength(0)
    expect(toggle().props['aria-expanded']).toBe(false)
    click(toggle())
    await flush()
    expect(toggle().props['aria-expanded']).toBe(true)
    expect(folders().map(folderName)).toEqual(['Downloads', 'Downloads', ...Array.from({ length: 8 }, (_, i) => 'Folder ' + i), 'Source', 'Target'])
    expect(content(view.root)).not.toContain('show_more')
    expect(selected(view).map(folderName)).toEqual(['Source'])
    expect(selected(view)[0].props.class).toContain('selected')
    // Selected state reuses the project's global selectable-card pattern, with no custom selected styling.
    expect(selected(view)[0].props.class).toContain('selectable-card')
    expect(nodes(view.root).some(node => String(node.props.class ?? '').split(/\s+/).includes('check'))).toBe(false)
    const component = readFileSync('src/components/lightbox/LightboxMoveToFolders.vue', 'utf8')
    expect(component).not.toMatch(/\.selected|\.check|selected-mark|✓|&#10003;/)
    click(folders().find(node => folderName(node) === 'Target')!)
    await flush()
    expect(actions.move).toHaveBeenCalledExactlyOnceWith('E:\\Trips')
    expect(actions.record).toHaveBeenCalledWith(expect.objectContaining({ origDir: 'D:\\Photos' }))
    click(toggle())
    await flush()
    expect(folders()).toHaveLength(0)
    expect(toggle().props['aria-expanded']).toBe(false)
  } finally { view.unmount() }
})

it('marks the current folder selected by bucketId', async () => {
  const { view } = await openFolders({ current: currentWithBucket })
  try {
    expect(selected(view).map(folderName)).toEqual(['Source'])
  } finally { view.unmount() }
})

it('distinguishes same-named folders in different directories by path', async () => {
  const downloads = { path: '/storage/1234-5678/Download/photo.jpg', data: { id: 'photo' }, type: 'IMAGE' }
  const { view, folders } = await openFolders({ current: downloads })
  try {
    const tiles = folders().filter(node => folderName(node) === 'Downloads')
    expect(tiles).toHaveLength(2)
    expect(tiles.map(node => node.props['aria-current'])).toEqual([undefined, 'true'])
  } finally { view.unmount() }
})

it('ignores a click on the current folder: no move, no undo record, no advance', async () => {
  const moved = vi.fn()
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Source'))
    await flush()
    await flush()
    expect(actions.move).not.toHaveBeenCalled()
    expect(actions.record).not.toHaveBeenCalled()
    expect(moved).not.toHaveBeenCalled()
    expect(selected(view).map(folderName)).toEqual(['Source'])
  } finally { view.unmount() }
})

it('emits moved after a successful move to another folder, and ignores double clicks while moving', async () => {
  const moved = vi.fn()
  let finish: (value: unknown) => void = () => {}
  actions.move.mockImplementation(() => new Promise(resolve => { finish = resolve }))
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Target'))
    click(folder('Folder 1'))
    expect(actions.move).toHaveBeenCalledTimes(1)
    emitter.emit('media_items_actioned', { type: 'IMAGE', action: 'move', query: 'ids:photo' } as any)
    finish({ data: {} })
    await flush()
    await flush()
    expect(moved).toHaveBeenCalledTimes(1)
    expect(moved.mock.calls[0][0]).toEqual({ id: 'photo', path: 'D:\\Photos\\photo.jpg', newPath: 'E:\\Trips\\photo.jpg', bucketId: 'target' })
    expect(gqlFetch).toHaveBeenCalledWith(expect.stringContaining('query images'), expect.objectContaining({ query: 'ids:"photo"' }))
    expect(actions.record).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('does not advance, record undo, or stay busy when the move fails', async () => {
  const moved = vi.fn()
  actions.move.mockResolvedValue(undefined)
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Target'))
    await flush()
    await flush()
    expect(actions.move).toHaveBeenCalledExactlyOnceWith('E:\\Trips')
    expect(moved).not.toHaveBeenCalled()
    expect(actions.record).not.toHaveBeenCalled()
    // Not busy any more: a later move can start.
    actions.move.mockImplementation(async () => {
      emitter.emit('media_items_actioned', { type: 'IMAGE', action: 'move', query: 'ids:photo' } as any)
      return { data: {} }
    })
    click(folder('Folder 2'))
    await flush()
    await flush()
    expect(actions.move).toHaveBeenCalledTimes(2)
    expect(moved).toHaveBeenCalledTimes(1)
  } finally { view.unmount() }
})

it('reopens the folder section collapsed after it was left expanded', async () => {
  const first = renderView(LightboxMoveToFolders, { current })
  try {
    click(nodes(first.root).find(node => node.tag === 'button')!)
    await flush()
    expect(nodes(first.root).some(node => node.tag === 'li')).toBe(true)
  } finally { first.unmount() }
  const reopened = renderView(LightboxMoveToFolders, { current })
  try {
    expect(nodes(reopened.root).some(node => node.tag === 'li')).toBe(false)
  } finally { reopened.unmount() }
})

it('reports the stored destination path when the moved image was renamed on a name collision', async () => {
  const moved = vi.fn()
  vi.mocked(gqlFetch).mockResolvedValue({ data: { images: [{ id: 'photo', path: 'E:\\Trips\\photo (1).jpg', bucketId: 'target' }] } } as any)
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Target'))
    await flush()
    await flush()
    expect(moved.mock.calls[0][0]).toMatchObject({ newPath: 'E:\\Trips\\photo (1).jpg', bucketId: 'target' })
  } finally { view.unmount() }
})

it('falls back to the destination folder and the picked bucket when the stored location cannot be read', async () => {
  const moved = vi.fn()
  vi.mocked(gqlFetch).mockRejectedValue(new Error('offline'))
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Target'))
    await flush()
    await flush()
    expect(moved.mock.calls[0][0]).toEqual({ id: 'photo', path: 'D:\\Photos\\photo.jpg', newPath: 'E:\\Trips\\photo.jpg', bucketId: 'target' })
  } finally { view.unmount() }
})

it('selects the destination folder once the moved image carries its new path and bucketId', async () => {
  const before = await openFolders({ current: currentWithBucket })
  try {
    expect(selected(before.view).map(folderName)).toEqual(['Source'])
  } finally { before.view.unmount() }
  // What lightbox.vue stores on the moved image after a successful move.
  const movedCurrent = { path: 'E:\\Trips\\photo.jpg', data: { id: 'photo', bucketId: 'target' }, type: 'IMAGE' }
  const again = await openFolders({ current: movedCurrent })
  try {
    expect(selected(again.view).map(folderName)).toEqual(['Target'])
    expect(again.folder('Target').props.class).toContain('selected')
    // A stale bucketId would keep the old folder selected, so the bucket must be updated too.
    expect(again.folder('Source').props['aria-current']).toBeUndefined()
  } finally { again.view.unmount() }
})

it('has no transfer animation: no ghost element, animation delay, or animation styles', async () => {
  const moved = vi.fn()
  const { view, folder } = await openFolders({ current, onMoved: moved })
  try {
    click(folder('Target'))
    await flush()
    await flush()
    expect(moved).toHaveBeenCalledTimes(1)
    expect(nodes(view.root).some(node => String(node.props.class ?? '').includes('ghost'))).toBe(false)
    expect(nodes(view.portal).some(node => String(node.props.class ?? '').includes('ghost'))).toBe(false)
  } finally { view.unmount() }
  for (const file of ['src/components/lightbox/LightboxMoveToFolders.vue', 'src/components/lightbox/lightbox.vue', 'src/components/lightbox/LightboxInfo.vue']) {
    const source = readFileSync(file, 'utf8')
    expect(source).not.toMatch(/lightbox-move-ghost|TRANSFER_MS|playTransfer|@keyframes/)
  }
})
