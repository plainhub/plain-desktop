import { expect, it } from 'vitest'
import { parseNoteMedia, withMediaWidth } from '@/lib/note-media'

it.each([
  ['<video src="fid:clip.mp4" controls></video>', '<video src="fid:clip.mp4" width="45%" controls></video>'],
  ['![video](fid:clip.mp4){width=40%}', '<video src="fid:clip.mp4" width="45%" controls></video>'],
  ['![a & b](fid:test.jpg "Title"){width=40%}', '<img src="fid:test.jpg" width="45%" alt="a &amp; b" title="Title" />'],
  ['![video](fid:test.mp4)', '<video src="fid:test.mp4" width="45%" controls></video>'],
  ['![Photo](fid:photo.jpg "Caption")', '<img src="fid:photo.jpg" width="45%" alt="Photo" title="Caption" />'],
  ['<img src="fid:photo.jpg" width="200" alt="Caption" />', '<img src="fid:photo.jpg" width="45%" alt="Caption" />'],
  ['<img src="fid:test.jpg" />', '<img src="fid:test.jpg" width="45%" />'],
])('round-trips resized media without changing its link or caption: %s', (source, expected) => {
  const original = parseNoteMedia(source)
  const sized = withMediaWidth(withMediaWidth(source, 70), 45)
  expect(sized).toBe(expected)
  expect(parseNoteMedia(sized)).toEqual({ ...original, width: '45%' })
})

it('limits drag widths to the note column', () => {
  expect(withMediaWidth('![video](fid:test.mp4)', 125)).toBe('<video src="fid:test.mp4" width="100%" controls></video>')
})
