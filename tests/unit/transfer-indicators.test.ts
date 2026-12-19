import { expect, it, vi } from 'vitest'
import TransferIndicators from '@/components/TransferIndicators.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import { zipTasks } from '@/lib/transfer-progress'
import { clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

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
  for (let i = 0; i < 12; i++) zipTasks.set(String(i), {
    context: 'test', status: i ? 'QUEUED' : 'SAVING', bytes: 7, total: 10,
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
    zipTasks.get('0')!.status = 'ERROR'
    await flush()
    expect(content(root)).toContain('!')
    expect(content(button)).not.toContain('!')
  } finally {
    unmount()
    zipTasks.clear()
    vi.unstubAllGlobals()
  }
})
