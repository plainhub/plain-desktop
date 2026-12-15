import { computed, shallowRef, watch, type Ref } from 'vue'
import { getGraphqlContextKey, gqlFetchOp } from '@/lib/api/gql-client'
import { audioLyricsByPathGQL } from '@/lib/api/query'

interface LyricLine {
  time: number | null
  text: string
}

export function lyricLines(source: string): LyricLine[] {
  const timed: LyricLine[] = []
  const plain: LyricLine[] = []
  const offset = Number(source.match(/^\s*\[offset:([+-]?\d+)\]/im)?.[1] ?? 0) / 1000
  for (const raw of source.split(/\r\n?|\n/)) {
    const line = raw.trim()
    if (!line || /^\[(?:ar|al|ti|by|offset|length|re|ve|au):.*\]$/i.test(line)) continue
    const stamps = [...line.matchAll(/\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*/gy)]
    const last = stamps.at(-1)
    if (!last) {
      plain.push({ time: null, text: line })
      continue
    }
    const text = line.slice(last.index + last[0].length)
    if (!text) continue
    for (const [, minutes, seconds, fraction] of stamps) {
      const time = Number(minutes) * 60 + Number(seconds) + Number('0.' + (fraction ?? '0')) - offset
      timed.push({ time: Math.max(0, time), text })
    }
  }
  if (!timed.length) return plain
  return timed.sort((a, b) => a.time! - b.time!)
}

export function useAudioLyrics(path: Ref<string>, position: Ref<number>) {
  const lines = shallowRef<LyricLine[]>([])
  const status = shallowRef<'loading' | 'load_failed' | 'no_lyrics'>('no_lyrics')
  watch([path, getGraphqlContextKey], async ([value], _, cleanup) => {
    lines.value = []
    status.value = 'no_lyrics'
    if (!value || value.startsWith('fid:')) return
    let active = true
    cleanup(() => { active = false })
    status.value = 'loading'
    try {
      const { data, errors } = await gqlFetchOp('audioLyricsByPathGQL', audioLyricsByPathGQL, { path: value })
      if (!active) return
      if (errors?.length) {
        status.value = 'load_failed'
        return
      }
      lines.value = lyricLines(data.audioLyricsByPath ?? '')
      status.value = 'no_lyrics'
    } catch {
      if (active) status.value = 'load_failed'
    }
  }, { immediate: true })

  const index = computed(() => {
    const rows = lines.value
    if (rows[0]?.time == null) return -1
    const seconds = position.value
    let start = 0
    let end = rows.length
    while (start < end) {
      const mid = Math.floor((start + end) / 2)
      if (rows[mid]!.time! <= seconds) start = mid + 1
      else end = mid
    }
    return start - 1
  })
  return { lines, status, index }
}
