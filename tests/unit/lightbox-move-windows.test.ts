import { expect, it, vi } from 'vitest'
import { h } from 'vue'
import { click, clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'
import LightboxMoveToFolders from '@/components/lightbox/LightboxMoveToFolders.vue'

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
    ] }, '')
    return { refetch: vi.fn() }
  },
}))
vi.mock('@/components/BucketThumb.vue', () => ({ default: { render: () => null } }))
vi.mock('@/components/lightbox/LightboxFileInfoItem.vue', () => ({ default: { setup(_: unknown, { slots }: any) { return () => h('div', slots.default?.()) } } }))
clientTemplate(LightboxMoveToFolders, 'src/components/lightbox/LightboxMoveToFolders.vue')

it('excludes the current Windows album and passes complete directories to move and undo', () => {
  const current = { path: 'D:\\Photos\\photo.jpg', data: { id: 'photo' }, type: 'IMAGE' }
  const view = renderView(LightboxMoveToFolders, { current })
  try {
    expect(content(view.root)).toBe('Target')
    click(nodes(view.root).find(node => node.tag === 'li')!)
    expect(actions.move).toHaveBeenCalledExactlyOnceWith('E:\\Trips')
    expect(actions.record).toHaveBeenCalledWith(expect.objectContaining({ origDir: 'D:\\Photos' }))
  } finally { view.unmount() }
})
