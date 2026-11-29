import { expect, it, vi } from 'vitest'
import { pickDesktopDirectory, readDesktopDirectories, selectDesktopDirectory } from '@/lib/desktop-download-directories'

const fixture = vi.hoisted(() => ({ saved: [] as string[], pick: vi.fn() }))
vi.mock('@tauri-apps/api/path', () => ({ downloadDir: async () => '/system/downloads' }))
vi.mock('@/lib/tauri-plugins', () => ({ open: fixture.pick }))
vi.mock('@/lib/api/native-client', () => ({
  nativeGraphql: async ({ variables }: { variables: { keys?: string[]; key?: string; value: string[] } }) => {
    if (variables.keys) {
      expect(variables.keys).toEqual(['desktop_download_dirs'])
      return { data: { prefs: { desktop_download_dirs: fixture.saved } } }
    }
    expect(variables.key).toBe('desktop_download_dirs')
    fixture.saved = variables.value
    return { data: { setPref: true } }
  },
}))

it('remembers folders and switches the default without losing the other choices', async () => {
  expect(await readDesktopDirectories()).toEqual(['/system/downloads'])
  fixture.pick.mockResolvedValueOnce('/first').mockResolvedValueOnce('/second').mockResolvedValueOnce(null)
  await pickDesktopDirectory()
  await pickDesktopDirectory()
  await selectDesktopDirectory('/first')
  await pickDesktopDirectory()
  expect(await readDesktopDirectories()).toEqual(['/first', '/second', '/system/downloads'])
})

it('keeps the eight most recently chosen folders in selection order', async () => {
  fixture.saved = []
  for (const dir of ['/a', '/b', '/c', '/d', '/e', '/f', '/g', '/h', '/i', '/c']) {
    await selectDesktopDirectory(dir)
  }
  expect(fixture.saved).toEqual(['/c', '/i', '/h', '/g', '/f', '/e', '/d', '/b'])
  expect(await readDesktopDirectories()).toEqual(fixture.saved)
})
