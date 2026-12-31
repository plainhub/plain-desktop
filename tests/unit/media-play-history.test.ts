import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const io = vi.hoisted(() => ({ context: 'owner-a', localMode: true, fetch: vi.fn(), emit: vi.fn() }))
vi.mock('@/lib/api/gql-client', () => ({ gqlFetch: io.fetch, getGraphqlContextKey: () => io.context, GqlError: class extends Error {} }))
vi.mock('@/lib/device/local-mode', () => ({ isLocalMode: () => io.localMode }))
vi.mock('@/lib/api/query', () => ({ mediaPlayHistoryGQL: 'history' }))
vi.mock('@/plugins/eventbus', () => ({ default: { emit: io.emit } }))
import { useMediaPlayHistory } from '@/hooks/media-play-history'

class MediaElement extends EventTarget {
  src = 'https://example.test/fs?id=owned'
  currentSrc = this.src
  currentTime = 0
  ended = false
  play = vi.fn(async () => { this.dispatchEvent(new Event('playing')) })
}
const element = () => new MediaElement() as unknown as HTMLMediaElement & { play: ReturnType<typeof vi.fn> }
const writes = () => io.fetch.mock.calls.filter(([document]) => document !== 'history')
beforeEach(() => {
  vi.useFakeTimers()
  io.context = 'owner-a'
  io.localMode = true
  io.emit.mockReset()
  io.fetch.mockReset().mockImplementation(async (document: string) => ({ data: document === 'history' ? { mediaPlayHistory: [{ positionMs: 18000 }] } : document.includes('mutation recordMediaPlay') ? { recordMediaPlay: true } : { saveMediaPlayProgress: true } }))
})
afterEach(() => vi.useRealTimers())

it.each(['AUDIO', 'VIDEO'] as const)('records actual %s play once, samples position and saves pause without duplicating play count', async type => {
  const media = element()
  const history = useMediaPlayHistory()
  const release = history.bind(media, { mediaId: 'owned', type }, () => true)
  expect(writes()).toHaveLength(0)
  media.currentTime = 0.125
  await media.play()
  await vi.advanceTimersByTimeAsync(0)
  expect(writes()[0]![1]).toEqual({ mediaId: 'owned', type, positionMs: 125 })
  media.currentTime = 2.75
  await vi.advanceTimersByTimeAsync(1000)
  media.dispatchEvent(new Event('pause'))
  await media.play()
  await vi.advanceTimersByTimeAsync(0)
  expect(writes().filter(([document]) => document.includes('mutation recordMediaPlay'))).toHaveLength(1)
  expect(writes().at(-1)![1]).toEqual({ mediaId: 'owned', type, positionMs: 2750 })
  media.currentTime = 8
  Object.assign(media, { ended: true })
  media.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(0)
  expect(writes().filter(([document]) => document.includes('mutation saveMediaPlayProgress'))).toHaveLength(4)
  expect(writes().at(-1)![1]).toEqual({ mediaId: 'owned', type, positionMs: 8000 })
  release()
  const count = writes().length
  await vi.advanceTimersByTimeAsync(3000)
  await media.play()
  expect(writes()).toHaveLength(count)
  expect(io.emit.mock.calls.filter(([event]) => event === 'audio_history_changed')).toHaveLength(type === 'AUDIO' ? 1 : 0)
})

it('restores a video before play and records the resumed position from the actual playing event', async () => {
  const media = element()
  const release = await useMediaPlayHistory().restoreAndPlay(media, { mediaId: 'owned', type: 'VIDEO', video: { positionMs: 18000 } }, () => true)
  await vi.advanceTimersByTimeAsync(0)
  expect(io.fetch.mock.calls.some(([doc]) => doc === 'history')).toBe(false)
  expect(media.currentTime).toBe(18)
  expect(media.play).toHaveBeenCalledOnce()
  expect(writes()[0]![1]).toEqual({ mediaId: 'owned', type: 'VIDEO', positionMs: 18000 })
  release?.()
})

it('keeps anonymous and unindexed playback independent of management history', async () => {
  const media = element()
  await useMediaPlayHistory().restoreAndPlay(media, undefined, () => true)
  expect(media.play).toHaveBeenCalledOnce()
  expect(io.fetch).not.toHaveBeenCalled()
})

it('uses the latest position without waiting for pending writes on reopen', async () => {
  let finish!: () => void
  io.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ data: { recordMediaPlay: true } }) }))
  const history = useMediaPlayHistory()
  const first = element()
  const entry = { mediaId: 'owned', type: 'VIDEO' as const, video: { positionMs: 3000 } }
  const release = await history.restoreAndPlay(first, entry, () => true)
  await vi.advanceTimersByTimeAsync(0)
  first.currentTime = 24
  first.dispatchEvent(new Event('pause'))
  release?.()
  const reopened = element()
  const start = history.restoreAndPlay(reopened, entry, () => true)
  await vi.advanceTimersByTimeAsync(0)
  try {
    expect(io.fetch.mock.calls.some(([document]) => document === 'history')).toBe(false)
    expect(reopened.play).toHaveBeenCalledOnce()
    expect(reopened.currentTime).toBe(24)
  } finally { finish(); (await start)?.() }
})

it('does not start a previous device video when metadata arrives', async () => {
  const media = element()
  const start = useMediaPlayHistory().restoreAndPlay(media, { mediaId: 'owned', type: 'VIDEO' }, () => true)
  io.context = 'owner-b'
  await start
  expect(media.play).not.toHaveBeenCalled()
  expect(media.currentTime).toBe(0)
  expect(writes()).toHaveLength(0)
})

it('keeps the restored video paused and records playback once the viewer presses Play after an autoplay block', async () => {
  const media = element()
  const blocked = vi.fn()
  media.play.mockRejectedValueOnce(new DOMException('Playback requires a user gesture', 'NotAllowedError'))
  const release = await useMediaPlayHistory().restoreAndPlay(
    media, { mediaId: 'owned', type: 'VIDEO', video: { positionMs: 18000 } }, () => true, blocked,
  )
  expect(blocked).toHaveBeenCalledOnce()
  expect(media.currentTime).toBe(18)
  expect(writes()).toHaveLength(0)

  await media.play()
  await vi.advanceTimersByTimeAsync(0)
  expect(writes()[0]![1]).toEqual({ mediaId: 'owned', type: 'VIDEO', positionMs: 18000 })
  release?.()
  expect(vi.getTimerCount()).toBe(0)
})

it('releases the binding when the browser refuses playback', async () => {
  const media = element()
  const error = new Error('Browser playback refused')
  media.play.mockRejectedValueOnce(error)
  await expect(useMediaPlayHistory().restoreAndPlay(media, { mediaId: 'owned', type: 'VIDEO' }, () => true)).rejects.toBe(error)
  media.dispatchEvent(new Event('playing'))
  await vi.advanceTimersByTimeAsync(2000)
  expect(writes()).toHaveLength(0)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['AUDIO', 'VIDEO'] as const)('does not save remote %s progress on sampling, pause, resume or end', async type => {
  io.localMode = false
  const media = element()
  const onEnded = vi.fn()
  const release = useMediaPlayHistory().bind(media, { mediaId: 'owned', type }, () => true, onEnded)
  await media.play()
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(1000)
  media.currentTime = 5
  media.dispatchEvent(new Event('pause'))
  await media.play()
  await vi.advanceTimersByTimeAsync(1000)
  Object.assign(media, { ended: true })
  media.dispatchEvent(new Event('ended'))
  await vi.advanceTimersByTimeAsync(0)
  expect(writes().filter(([document]) => document.includes('mutation saveMediaPlayProgress'))).toHaveLength(0)
  expect(writes().filter(([document]) => document.includes('mutation recordMediaPlay'))).toHaveLength(1)
  expect(onEnded).toHaveBeenCalledOnce()
  release()
})

it('uses positions delivered before metadata and only starts the latest A after A/B/A switches', async () => {
  const history = useMediaPlayHistory()
  let selection = 0
  async function select(id: string) {
    const request = ++selection
    const video = element()
    let ready!: (el: HTMLMediaElement) => void
    const metadata = new Promise<HTMLMediaElement>(resolve => { ready = resolve })
    const row = { positionMs: 0 }
    const started = history.restoreAndPlay(metadata, { mediaId: id, type: 'VIDEO', video: row }, () => selection === request)
    return { video, row, ready: () => ready(video), started }
  }
  const a = await select('a')
  const b = await select('b')
  const latest = await select('a')
  latest.row.positionMs = 7000
  expect(latest.video.play).not.toHaveBeenCalled()
  latest.ready()
  const release = await latest.started
  a.ready(); b.ready()
  b.row.positionMs = 9000; a.row.positionMs = 11000
  await Promise.all([a.started, b.started])
  expect([a.video.currentTime, b.video.currentTime, latest.video.currentTime]).toEqual([0, 0, 7])
  expect(a.video.play).not.toHaveBeenCalled()
  expect(b.video.play).not.toHaveBeenCalled()
  expect(latest.video.play).toHaveBeenCalledOnce()
  release?.()
})

it('starts another video while the previous play is still being recorded', async () => {
  const history = useMediaPlayHistory()
  let finish!: () => void
  io.fetch.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ data: { recordMediaPlay: true } }) }))
  const first = element()
  const stopFirst = history.bind(first, { mediaId: 'previous', type: 'VIDEO' }, () => true)
  await first.play()
  await vi.advanceTimersByTimeAsync(0)
  stopFirst()
  const next = element()
  const started = history.restoreAndPlay(next, { mediaId: 'next', type: 'VIDEO' }, () => true)
  await vi.advanceTimersByTimeAsync(0)
  try { expect(next.play).toHaveBeenCalledOnce() }
  finally { finish(); (await started)?.() }
})

it('starts an unplayed video without seeking back to its current position', async () => {
  const player = element()
  const seek = vi.fn()
  Object.defineProperty(player, 'currentTime', { get: () => 0, set: seek })
  const stop = await useMediaPlayHistory().restoreAndPlay(player, { mediaId: 'new', type: 'VIDEO' }, () => true)
  expect(player.play).toHaveBeenCalledOnce()
  expect(seek).not.toHaveBeenCalled()
  stop?.()
})

it('plays as soon as metadata arrives without waiting for a history request or a late seek', async () => {
  const player = element()
  const video = { id: 'fixture', positionMs: undefined as number | undefined }
  const stop = await useMediaPlayHistory().restoreAndPlay(player, { mediaId: video.id, type: 'VIDEO', video }, () => true)
  expect(io.fetch.mock.calls.some(([doc]) => doc === 'history')).toBe(false)
  expect(player.play).toHaveBeenCalledOnce()
  video.positionMs = 25000
  await vi.advanceTimersByTimeAsync(0)
  expect(player.currentTime).toBe(0)
  stop?.()
})
