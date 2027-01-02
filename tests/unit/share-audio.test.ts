import { expect, it, vi } from 'vitest'
import { h, ref, type Ref } from 'vue'
import type { ISource } from '@/components/lightbox/types'
import { flush, renderView } from '../helpers/vue-node-renderer'
import { useShareActions } from '@/views/share/hooks/useShareActions'
import type { SharedFile, SharedInfo } from '@/lib/api/guest'

const { guestUrl, openMedia } = vi.hoisted(() => ({
  guestUrl: vi.fn(() => '/guest-preview'),
  openMedia: vi.fn(),
}))
vi.mock('@/lib/api/guest', () => ({ getSharedFileUrl: guestUrl }))
vi.mock('@/hooks/open-media', () => ({
  useOpenMedia: (sources: Ref<ISource[]>, opts: { readOnly: boolean }) => ({
    open: (index: number) => openMedia(index, sources.value, opts.readOnly),
  }),
}))

it('plays a guest audio row using the share token and excludes it from picture navigation', async () => {
  const entries = ref<SharedFile[]>(['fixture.wav', 'fixture.jpg', 'fixture.mp4'].map(name => ({
    name, relativePath: '/shared/' + name, size: 128, isDir: false, hasThumb: false, mimeType: '',
  })))
  const info = ref<SharedInfo>({ name: 'Fixture', urlToken: 'guest-token', entries: entries.value, readOnly: true, requiresPassword: false, expiresAt: null })
  let share!: ReturnType<typeof useShareActions>
  const play = vi.fn().mockResolvedValue(undefined)
  const view = renderView({ setup() {
    share = useShareActions(ref('fixture-share'), info, entries, vi.fn())
    return () => h('audio', { ref: share.player.element, src: share.player.src.value })
  } }, {}, {}, element => {
    if (element.tag === 'audio') Object.assign(element, { play, pause: vi.fn(), removeEventListener: vi.fn() })
  })
  try {
    share.onItemClick(entries.value[0]!)
    await flush()
    expect(guestUrl).toHaveBeenCalledExactlyOnceWith('guest-token', 'fixture-share', '/shared/fixture.wav')
    expect(play).toHaveBeenCalledOnce()
    expect(openMedia).not.toHaveBeenCalled()
    share.onItemClick(entries.value[2]!)
    expect(openMedia).toHaveBeenCalledWith(1, [
      expect.objectContaining({ name: 'fixture.jpg', remote: true }), expect.objectContaining({ name: 'fixture.mp4', remote: true }),
    ], true)
  } finally { view.unmount() }
})
