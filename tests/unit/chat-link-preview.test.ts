import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'
import { addLinksToURLs } from '@/lib/strutil'
import VIconButton from '@/components/base/VIconButton.vue'

const fixture = vi.hoisted(() => ({
  resource: vi.fn((_: unknown, image: string) => 'local-' + image),
  mutate: vi.fn<(input: { urls: string[]; groupId: string | null }) => Promise<unknown>>(),
  openUrl: vi.fn(),
}))
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ urlTokenKey: new Uint8Array(32).fill(7) }) }))
vi.mock('@/lib/api/file', () => ({ getChatFileId: fixture.resource, getFileUrl: (id: string) => '/fs?id=' + encodeURIComponent(id) }))
vi.mock('@/lib/browser', () => ({ openUrl: fixture.openUrl }))
vi.mock('@/lib/api/mutation', () => ({
  addBookmarksGQL: 'addBookmarks',
  initMutation: () => ({ mutate: fixture.mutate }),
}))
import ChatLinkPreviews from '@/views/chat/ChatLinkPreviews.vue'

const dropdown = {
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup(props: { modelValue?: boolean }, { slots, emit }: any) {
    return () => h('div', [
      h('div', { 'data-trigger': true, onClick: (event: Event) => {
        event.stopPropagation()
        emit('update:modelValue', !props.modelValue)
      } }, slots.trigger()),
      ...(props.modelValue ? slots.default() : []),
    ])
  },
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

function view(images: (string | null)[]) {
  vi.stubGlobal('window', new EventTarget())
  const previews = images.map((image, i) => ({
    url: `https://example.invalid/${i}`, domain: 'example.invalid', title: `Fixture ${i}`, description: null,
    image, imageWidth: i === 0 ? 200 : 30, imageHeight: i === 0 ? 200 : 30,
  }))
  const text = '<b>\n' + previews.map(p => p.url).join(' and ') + ' https://unfetched.invalid/'
  const component = clientTemplate({ ...ChatLinkPreviews }, 'src/views/chat/ChatLinkPreviews.vue')
  const { root, unmount } = renderView(component, { text, previews }, {
    VDropdown: dropdown,
    VIconButton: clientTemplate({ ...VIconButton }, 'src/components/base/VIconButton.vue'),
    VCircularProgress: { render: () => h('span', { 'data-spinner': true }) },
  })
  const all = () => nodes(root)
  const open = async (index: number) => {
    click(all().filter(el => el.props['aria-label'] === 'preview')[index]!.parent!)
    await flush()
  }
  const button = (label: string) => all().find(el => el.props['aria-label'] === label)!
  return { root, all, open, button, unmount }
}

it('keeps links clickable without fetching images until the corresponding eye opens', async () => {
  const { root, all, open, button, unmount } = view(['fid:' + 'a'.repeat(64), 'fid:' + 'b'.repeat(64)])
  try {
    expect(all().filter(el => el.tag === 'a').map(el => el.props.href)).toEqual(['https://example.invalid/0', 'https://example.invalid/1', 'https://unfetched.invalid/'])
    expect(all().filter(el => el.props['aria-label'] === 'preview')).toHaveLength(3)
    expect(content(root)).not.toContain('Fixture')
    expect(fixture.resource).not.toHaveBeenCalled()
    await open(0)
    expect(all().find(el => el.props.class === 'preview-image')?.props.src).toBe('/fs?id=local-fid%3A' + 'a'.repeat(64))
    expect(content(root)).toContain('Fixture 0')
    expect(fixture.resource).toHaveBeenCalledOnce()
    await open(1)
    expect(content(root)).not.toContain('Fixture 0')
    expect(all().find(el => el.props.class === 'preview-small-icon')?.props.src).toBe('/fs?id=local-fid%3A' + 'b'.repeat(64))
    expect(button('close_preview')).toBeUndefined()
    await open(1)
    expect(content(root)).not.toContain('Fixture')
    await open(2)
    expect(button('actions')).toBeDefined()
    window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' }))
    await flush()
    expect(button('actions')).toBeUndefined()
  } finally { unmount() }
})

it('does not load nullable, external or filesystem images even when opened', async () => {
  const { all, open, unmount } = view([null, 'https://tracker.invalid/pixel.svg', '/private/non-public.png'])
  try {
    for (const index of [0, 1, 2]) {
      await open(index)
      expect(all().some(el => el.tag === 'img')).toBe(false)
    }
    expect(fixture.resource).not.toHaveBeenCalled()
  } finally { unmount() }
})

it('saves the selected link once without opening it and keeps the preview usable', async () => {
  const { all, open, button, unmount } = view([null, null])
  try {
    let finishSaving!: (value: unknown) => void
    fixture.mutate.mockReturnValueOnce(new Promise(resolve => { finishSaving = resolve }))
    await open(1)
    const trigger = button('actions').parent!
    expect(trigger.props['data-trigger']).toBe(true)
    click(trigger)
    await flush()
    const action = all().find(el => content(el) === 'add_to_bookmarks' && el.tag === 'button')!
    expect(action.props.class).toBe('dropdown-item')
    click(action)
    click(action)
    await flush()
    expect(button('actions').props.disabled).toBe(true)
    expect(fixture.mutate).toHaveBeenCalledExactlyOnceWith({ urls: ['https://example.invalid/1'], groupId: null })
    expect(fixture.openUrl).not.toHaveBeenCalled()
    finishSaving(undefined)
    await flush()
    expect(button('actions').props.disabled).toBe(false)
    click(all().find(el => el.props.class === 'preview-content')!)
    expect(fixture.openUrl).toHaveBeenCalledExactlyOnceWith('https://example.invalid/1')
  } finally { unmount() }
})

it('preserves escaped text, line breaks, mail links and whole URLs in other messages', () => {
  const email = ['sample', 'example.test'].join('@')
  expect(addLinksToURLs(`<b>\n${email} https://example.invalid/x?a=1&b=2`)).toBe(
    `&#60;b&#62;<br /><a href="mailto:${email}">${email}</a> <a href="https://example.invalid/x?a=1&#38;b=2" target="_blank">https://example.invalid/x?a=1&#38;b=2</a>`
  )
})
