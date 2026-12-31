import { expect, it } from 'vitest'
import { build } from 'vite'
import { isTauriBuildMode } from '../../build-support/app-mode'

it('keeps app entry points free of unrelated features and bounds media requests', async () => {
  const result = await build({ logLevel: 'error', build: { write: false } })
  if (!('output' in result)) throw new Error('Expected a single Web build')
  const chunks = result.output.filter(chunk => chunk.type === 'chunk')
  const isTauri = isTauriBuildMode('production', process.env.VITE_APP_MODE)
  const icons = ['bluetooth-rounded', 'wifi-rounded', 'wifi-tethering-rounded']
  if (isTauri) icons.push('remove-rounded', 'filter-none-outline-rounded', 'crop-square-outline', 'close-rounded')
  for (const icon of icons) {
    expect(chunks.some(chunk => chunk.moduleIds.includes('\0plain-icon:material-symbols/' + icon)), icon).toBe(true)
  }
  const capture = ['/screen-capture/bootstrap.ts', '/ChatCaptureButton.vue']
  for (const suffix of capture) {
    expect(chunks.some(chunk => chunk.moduleIds.some(id => id.endsWith(suffix))), suffix).toBe(isTauri)
  }
  function load(loaded: Set<string>, ...entries: string[]) {
    const files = new Set<string>()
    function visit(name: string) {
      if (loaded.has(name)) return
      const chunk = chunks.find(c => c.fileName === name)!
      loaded.add(name)
      for (const id of chunk.moduleIds) files.add(id)
      chunk.imports.forEach(visit)
    }
    for (const entry of entries) {
      const chunk = chunks.find(c => c.moduleIds.some(id => id.endsWith(entry)))
      if (!chunk) throw new Error('Missing entry ' + entry)
      visit(chunk.fileName)
    }
    return [...files].join('\n')
  }
  if (isTauri) {
    const captureLoaded = new Set<string>()
    const captureStartup = load(captureLoaded, '/src/main.ts', '/screen-capture/bootstrap.ts', '/@tauri-apps/api/webviewWindow.js', '/@tauri-apps/api/event.js')
    expect(captureStartup).not.toMatch(/bootstrap\/full-app\.ts|HomeView\.vue|ScreenCaptureToolbar\.vue|useAnnotationSession\.ts|PixiEditorRenderer\.ts|node_modules\/pixi\.js|node_modules\/yjs\//)
    expect(captureLoaded.size).toBeLessThanOrEqual(15)
    const annotation = load(new Set(captureLoaded), '/composables/useAnnotationSession.ts', '/screen-capture/ScreenCaptureToolbar.vue')
    expect(annotation).not.toMatch(/bootstrap\/full-app\.ts|PixiEditorRenderer\.ts|node_modules\/pixi\.js/)
    const quickExport = load(new Set(captureLoaded), '/composables/useImageEditorExport.ts')
    expect(quickExport).not.toMatch(/bootstrap\/full-app\.ts|useAnnotationSession\.ts|node_modules\/yjs\//)
  }
  const loaded = new Set<string>()
  const startup = load(loaded, '/src/main.ts', '/bootstrap/full-app.ts', '/home/HomeView.vue', '/home/HomeSidebar.vue')
  for (const suffix of capture) expect.soft(startup).not.toContain(suffix)
  expect.soft(loaded.size).toBeLessThanOrEqual(20)
  expect.soft(startup).not.toMatch(/emoji-shortcodes-iamcal|ImagesView\.vue|TerminalView\.vue|\/locales\/(?!en-US\/)/)
  expect.soft(startup.match(/@noble\/curves/)?.[0]).toBeUndefined()
  expect.soft(startup.match(/@tauri-apps\/api\/window\.js/)?.[0]).toBeUndefined()
  const optionalDialogs = /(?:NearbyView|AccessSettingsDialog|AIImageSearchModal|DirectoryPickerModal|FileTransferModal)\.vue/
  expect.soft(startup).not.toMatch(optionalDialogs)
  const chat = load(new Set(loaded), '/ChatView.vue', '/ChatSidebar.vue')
  expect.soft(chat.match(/CaptureShortcutModal|shortcut-recorder|MediaToolbar|media-(?:list|selection|updates|download|page-upload)\.ts/)?.[0]).toBeUndefined()
  expect.soft(chat).not.toMatch(optionalDialogs)
  const textFile = load(new Set(loaded), '/TextFileView.vue')
  for (const modules of [chat, textFile]) {
    expect.soft(modules.match(/katex|markdown-renderer|markdown-it/)?.[0]).toBeUndefined()
  }
  const before = loaded.size
  for (const page of ['Images', 'Videos', 'Files']) {
    const route = new Set(loaded)
    const modules = load(route, `/${page}View.vue`, `/${page}Sidebar.vue`)
    expect.soft(route.size - before).toBeLessThanOrEqual(12)
    expect.soft(modules).not.toMatch(optionalDialogs)
    if (page === 'Files') expect(modules.match(/MediaToolbar\.vue|katex|markdown-renderer|emoji-shortcodes-iamcal/)?.[0]).toBeUndefined()
  }
}, 30000)
