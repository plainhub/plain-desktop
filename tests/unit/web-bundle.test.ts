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
  const capture = ['/screen-capture/main.ts', '/screen-capture/bootstrap.ts']
  for (const suffix of capture) {
    expect(chunks.some(chunk => chunk.moduleIds.some(id => id.endsWith(suffix))), suffix).toBe(false)
  }
  expect(chunks.some(chunk => chunk.moduleIds.some(id => id.endsWith('/ChatCaptureButton.vue')))).toBe(isTauri)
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

it.runIf(isTauriBuildMode('production', process.env.VITE_APP_MODE))('builds a standalone capture entry without any main-app assets or early annotation imports', async () => {
  const result = await build({ mode: 'tauri-capture', logLevel: 'error', build: { write: false } })
  if (!('output' in result)) throw new Error('Expected an independent capture build')
  const chunks = result.output.filter(chunk => chunk.type === 'chunk')
  expect(result.output.some(asset => asset.fileName === 'screen-capture.html')).toBe(true)
  expect(result.output.every(asset => asset.fileName === 'screen-capture.html' || asset.fileName.startsWith('capture-assets/'))).toBe(true)
  const allModules = chunks.flatMap(chunk => chunk.moduleIds).join('\n')
  expect(allModules).not.toMatch(/\/src\/main\.ts|bootstrap\/full-app\.ts|HomeView\.vue|ChatView\.vue|useImageEditorCore\.ts|PixiEditorRenderer\.ts|lib\/download-batch\.ts|node_modules\/(?:pixi\.js|vue-router|vue-i18n|pinia)\//)
  const entry = chunks.find(chunk => chunk.isEntry)!
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    chunks.find(chunk => chunk.fileName === file)!.imports.forEach(visit)
  }
  visit(entry.fileName)
  // The bootstrap needs the Tauri window identity and event bridge before its first frame.
  for (const suffix of ['/@tauri-apps/api/webviewWindow.js', '/@tauri-apps/api/event.js']) {
    const chunk = chunks.find(chunk => chunk.moduleIds.some(id => id.endsWith(suffix)))!
    visit(chunk.fileName)
  }
  const captureStartup = chunks.filter(chunk => seen.has(chunk.fileName)).flatMap(chunk => chunk.moduleIds).join('\n')
  expect(captureStartup).not.toMatch(/ScreenCaptureToolbar\.vue|useAnnotationSession\.ts|node_modules\/yjs\//)
  expect(seen.size).toBeLessThanOrEqual(15)
}, 30000)
