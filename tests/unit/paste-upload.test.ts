import { expect, it } from 'vitest'
import { ref } from 'vue'
import { pasteToUpload } from '@/hooks/upload'
import { mediaFileFilters } from '@/lib/media/file-filters'
import type { IUploadItem } from '@/stores/temp'

function paste(...names: string[]) {
  const files = names.map(name => new File(['fixture'], name, { type: name.endsWith('.png') ? 'image/png' : '' }))
  return Object.assign(new Event('paste', { cancelable: true }), { clipboardData: { files } }) as unknown as ClipboardEvent
}

it('preserves copied filenames and gives clipboard images timestamped names in one batch', async () => {
  const uploads = ref<IUploadItem[]>([])
  const event = paste('image.png', 'photo.png', 'data.bin')
  pasteToUpload(event, '/files', uploads)
  expect(uploads.value.map(item => item.file.name)).toEqual([expect.stringMatching(/^image-\d+\.png$/), 'photo.png', 'data.bin'])
  expect(new Set(uploads.value.map(item => item.batchId)).size).toBe(1)
  expect(await uploads.value[0].file.text()).toBe('fixture')
  expect(uploads.value[0].file.type).toBe('image/png')
  expect(event.defaultPrevented).toBe(true)
})

it.each([['IMAGE', 'photo.png'], ['VIDEO', 'clip.MP4'], ['AUDIO', 'music.mp3'], ['DOC', 'notes.md']] as const)(
  'filters %s files like drag and drop', (type, name) => {
    const uploads = ref<IUploadItem[]>([])
    pasteToUpload(paste('photo.png', 'clip.MP4', 'music.mp3', 'notes.md'), '/selected', uploads, mediaFileFilters[type])
    expect(uploads.value).toMatchObject([{ dir: '/selected', baseDir: '/selected', file: { name } }])
    const unrelated = paste('data.bin')
    pasteToUpload(unrelated, '/selected', uploads, mediaFileFilters[type])
    expect(unrelated.defaultPrevented).toBe(false)
    expect(uploads.value).toHaveLength(1)
  },
)
