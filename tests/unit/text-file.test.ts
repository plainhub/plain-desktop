import { expect, it } from 'vitest'
import { isTextFile } from '@/lib/text-file'

it('matches text files by the final path component on both platforms', () => {
  for (const path of ['src/main.TS', 'C:\\project\\Makefile', '.env', 'docs/README']) expect(isTextFile(path)).toBe(true)
  for (const path of ['photo.jpg', 'file.ts.png', 'notes.txt/image', 'README\\archive.zip']) expect(isTextFile(path)).toBe(false)
})
