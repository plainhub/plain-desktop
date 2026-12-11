import { expect, it, vi } from 'vitest'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import LightboxMoveToFolders from '@/components/lightbox/LightboxMoveToFolders.vue'
import LightboxFileInfoItem from '@/components/lightbox/LightboxFileInfoItem.vue'

const actions = vi.hoisted(() => ({ move: vi.fn(), record: vi.fn() }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
vi.mock('@/hooks/media', () => ({ useMoveItems: () => ({ moveItems: () => 'ids:photo', doMoveItems: actions.move }) }))
vi.mock('@/hooks/organize-undo', () => ({ useOrganizeUndo: () => ({ record: actions.record }) }))
vi.mock('@/lib/api/query', () => ({
  mediaBucketsGQL: 'buckets',
  initQuery: ({ handle }: any) => {
    handle({ mediaBuckets: [
      { id: 'current', name: 'Source', coverItems: [{ path: 'd:/photos/cover.jpg' }] },
      { id: 'target', name: 'Target', coverItems: [{ path: 'E:\\Trips\\cover.jpg' }] },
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

const current = { path: 'D:\\Photos\\photo.jpg', data: { id: 'photo' }, type: 'IMAGE' }

it('starts collapsed, shows every destination on expansion, and moves to the selected Windows directory', async () => {
  const view = renderView(LightboxMoveToFolders, { current })
  const folders = () => nodes(view.root).filter(node => node.tag === 'li')
  const toggle = () => nodes(view.root).find(node => node.tag === 'button' && content(node).trim() === 'move_to_folder')!
  try {
    expect(folders()).toHaveLength(0)
    expect(toggle().props['aria-expanded']).toBe(false)
    click(toggle())
    await flush()
    expect(toggle().props['aria-expanded']).toBe(true)
    expect(folders().map(content)).toEqual([...Array.from({ length: 8 }, (_, i) => 'Folder ' + i), 'Target'])
    expect(content(view.root)).not.toContain('show_more')
    click(folders()[8])
    expect(actions.move).toHaveBeenCalledExactlyOnceWith('E:\\Trips')
    expect(actions.record).toHaveBeenCalledWith(expect.objectContaining({ origDir: 'D:\\Photos' }))
    click(toggle())
    await flush()
    expect(folders()).toHaveLength(0)
    expect(toggle().props['aria-expanded']).toBe(false)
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
