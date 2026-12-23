import { afterEach, expect, it, vi } from 'vitest'
import FeedSaveToNotesButton from '@/views/feeds/FeedSaveToNotesButton.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { saveFeedEntriesToNotesGQL } from '@/lib/api/mutation'
import { click, clientTemplate, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const { gqlFetch, notify, emit } = vi.hoisted(() => ({
  gqlFetch: vi.fn(), notify: vi.fn(), emit: vi.fn(),
}))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch }))
vi.mock('@/components/toaster', () => ({ default: notify }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit } }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

clientTemplate(FeedSaveToNotesButton, 'src/views/feeds/FeedSaveToNotesButton.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')

afterEach(() => {
  vi.clearAllMocks()
  vi.useRealTimers()
})

it.each(['ids:entry', 'ids:entry,neighbor'])('animates the successful save of %s and restores the button', async query => {
  vi.useFakeTimers()
  gqlFetch.mockResolvedValue({ data: { saveFeedEntriesToNotes: true } })
  const view = renderView(FeedSaveToNotesButton, { query }, { VIconButton, VCircularProgress: () => null })
  const button = () => nodes(view.root).find(node => node.tag === 'button')!
  const hasCheck = () => nodes(button()).some(node => node.props.class === 'success-pop')
  try {
    expect(hasCheck()).toBe(false)
    click(button())
    await flush()
    expect(gqlFetch).toHaveBeenCalledExactlyOnceWith(saveFeedEntriesToNotesGQL, { query }, { dedupe: false })
    expect(hasCheck()).toBe(true)
    expect(notify).not.toHaveBeenCalled()
    expect(emit).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1500)
    await flush()
    expect(hasCheck()).toBe(false)
    click(button())
    await flush()
    expect(hasCheck()).toBe(true)
    expect(gqlFetch).toHaveBeenCalledTimes(2)
  } finally {
    view.unmount()
  }
  expect(vi.getTimerCount()).toBe(0)
})

it('preserves failure feedback without displaying a successful check', async () => {
  const message = 'Unable to save article'
  gqlFetch.mockResolvedValue({ errors: [{ message }] })
  const view = renderView(FeedSaveToNotesButton, { query: 'ids:entry' }, { VIconButton, VCircularProgress: () => null })
  try {
    click(nodes(view.root).find(node => node.tag === 'button')!)
    await flush()
    expect(emit).toHaveBeenCalledExactlyOnceWith('toast', message)
    expect(nodes(view.root).some(node => node.props.class === 'success-pop')).toBe(false)
    expect(notify).not.toHaveBeenCalled()
  } finally {
    view.unmount()
  }
})

it('requires a selection before saving from the list', async () => {
  const view = renderView(FeedSaveToNotesButton, { query: undefined }, { VIconButton, VCircularProgress: () => null })
  try {
    click(nodes(view.root).find(node => node.tag === 'button')!)
    await flush()
    expect(notify).toHaveBeenCalledExactlyOnceWith('select_first', 'error')
    expect(gqlFetch).not.toHaveBeenCalled()
    expect(nodes(view.root).some(node => node.props.class === 'success-pop')).toBe(false)
  } finally {
    view.unmount()
  }
})
