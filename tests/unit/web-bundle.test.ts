import { expect, it } from 'vitest'
import { build } from 'vite'

it('keeps startup, gallery and directory requests bounded without pulling in other pages or locales', async () => {
  const result = await build({ logLevel: 'error', build: { write: false } })
  if (!('output' in result)) throw new Error('Expected a single Web build')
  const chunks = result.output.filter(chunk => chunk.type === 'chunk')
  expect(chunks.some(chunk => chunk.moduleIds.some(id => id.endsWith('/screen-capture/bootstrap.ts')))).toBe(false)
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
  const startup = load(loaded, '/src/main.ts', '/bootstrap/full-app.ts', '/home/HomeView.vue')
  expect.soft(loaded.size).toBeLessThanOrEqual(20)
  expect.soft(startup).not.toMatch(/emoji-shortcodes-iamcal|ImagesView\.vue|TerminalView\.vue|\/locales\/(?!en-US\/)/)
  const before = loaded.size
  for (const page of ['Images', 'Files']) {
    const route = new Set(loaded)
    const modules = load(route, `/${page}View.vue`, `/${page}Sidebar.vue`)
    expect.soft(route.size - before).toBeLessThanOrEqual(12)
    if (page === 'Files') expect(modules.match(/MediaToolbar\.vue|katex|markdown-renderer|emoji-shortcodes-iamcal/)?.[0]).toBeUndefined()
  }
}, 30000)
