import { expect, it } from 'vitest'
import { formatNotePreview, getMarkdownTitle } from '@/lib/strutil'

it('replaces video tags before truncating previews and in headings', () => {
  const video = `<video src="fid:${'a'.repeat(64)}.mp4" width="40%" controls></video>`
  const prefix = 'a'.repeat(49)
  expect(getMarkdownTitle(`${prefix}${video}后`)).toBe(prefix + '🎬')
  expect(getMarkdownTitle(`前${video}后`)).toBe('前🎬后')
  expect(getMarkdownTitle(`# <img src="a.png">${video}`)).toBe('🖼🎬')
  expect(getMarkdownTitle('![video](fid:xxx.mp4){width=40%}![alt][id]')).toBe('🎬🖼')
})

it('formats previously saved sidebar previews without changing surrounding text', () => {
  expect(formatNotePreview('前<VIDEO src="fid:123')).toBe('前🎬')
  expect(formatNotePreview('<video controls></video><video src="x"/>')).toBe('🎬🎬')
  expect(formatNotePreview('<videographer>')).toBe('<videographer>')
})
