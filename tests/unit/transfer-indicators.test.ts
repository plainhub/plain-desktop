import { expect, it, vi } from 'vitest'
import TransferIndicators from '@/components/TransferIndicators.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import { downloadBatches } from '@/lib/transfer-progress'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const subscriptions = vi.hoisted(() => ({ subscribe: vi.fn((_field: string, _next: (rows: unknown[]) => void) => vi.fn()) }))
vi.mock('@/lib/api/subscription-client', () => ({ graphqlSubscriptions: subscriptions }))
vi.mock('@/lib/api/gql-client', () => ({ getGraphqlContextKey: () => 'test' }))
vi.mock('@/lib/download-records', () => ({ restoreDownloadRecords: vi.fn(), setOwnDownloadClientId: vi.fn() }))
vi.mock('@/lib/device/client-id', () => ({ getDesktopClientId: () => 'test' }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
clientTemplate(TransferIndicators, 'src/components/TransferIndicators.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(VCircularProgress, 'src/components/base/VCircularProgress.vue')

it('renders the task count and progress outside the button that clips its ripple', async () => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('__IS_TAURI__', false)
  downloadBatches.set('0', {
    id: '0', kind: 'browser', directory: 'Downloads', label: 'files', bytes: 7, totalBytes: 10, totalFiles: 1,
    done: 0, failedItems: [], active: new Map(), controls: new Set(), paused: false, createdAt: 1, updatedAt: 1,
  })
  subscriptions.subscribe.mockImplementationOnce((_field, next) => {
    next(Array.from({ length: 12 }, (_, id) => ({ id: String(id), type: 'CREATE_ZIP', status: id ? 'QUEUED' : 'DONE' })))
    return vi.fn()
  })
  const { root, unmount } = renderView(TransferIndicators, {}, { VIconButton, VCircularProgress })
  try {
    await flush()
    const button = nodes(root).find(n => n.tag === 'button')!
    expect(content(root)).toContain('12')
    expect(content(root)).toContain('70%')
    expect(content(button)).not.toContain('12')
    expect(content(button)).not.toContain('70%')
    expect(nodes(button).some(n => n.props.class?.includes('ring'))).toBe(false)
    downloadBatches.get('0')!.failedItems.push({ id: 0, name: 'test', size: 10, bytes: 7, source: { url: 'fixture' }, error: 'failed' })
    await flush()
    expect(content(root)).toContain('!')
    expect(content(button)).not.toContain('!')
  } finally {
    unmount()
    downloadBatches.clear()
    vi.unstubAllGlobals()
  }
})
