import { beforeEach, expect, it, vi } from 'vitest'
import { createSSRApp, h, ref } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { createI18n } from 'vue-i18n'
import { parseDocument } from 'htmlparser2'

vi.mock('@/lib/api/file', () => ({
  getFileUrlByPath: vi.fn((_key: Uint8Array | null, path: string) => `/resource?path=${encodeURIComponent(path)}`),
}))

import { getFileUrlByPath } from '@/lib/api/file'
import { useMarkdown, useSafeMarkdown } from '@/hooks/markdown'

function elements(source: string) {
  const nodes = parseDocument(source).children
  const found: Array<{ name: string; attribs: Record<string, string> }> = []
  const visit = (node: (typeof nodes)[number]) => {
    if ('name' in node && 'attribs' in node) found.push(node)
    if ('children' in node) node.children.forEach(visit)
  }
  nodes.forEach(visit)
  return found
}

beforeEach(() => vi.clearAllMocks())

it('preserves heading anchors and resolves local Markdown resources with the current key', async () => {
  const key = ref<Uint8Array | null>(new Uint8Array([1, 2]))
  const renderer = useMarkdown(ref({ appDir: '/library' }), key)
  const html = await renderer.render('# Chapter\n\n# Chapter\n\n[Note](app://notes/one.md)\n\n![Image](fid:photo)')
  const tags = elements(html)
  expect(tags.filter((node) => node.name === 'h1').map((node) => node.attribs.id)).toEqual(['chapter', 'chapter-1'])
  expect(getFileUrlByPath).toHaveBeenCalledTimes(2)
  expect(getFileUrlByPath).toHaveBeenCalledWith(key.value, '/library/notes/one.md')
  expect(getFileUrlByPath).toHaveBeenCalledWith(key.value, 'fid:photo')
  expect(tags.find((node) => node.name === 'img')?.attribs).toMatchObject({ src: '/resource?path=fid%3Aphoto', 'data-attachment': '' })
})

it.each([
  { mode: 'trusted', factory: useMarkdown },
  { mode: 'safe', factory: useSafeMarkdown },
])('blocks raw HTML tags, event handlers, and unsafe URI schemes in $mode Markdown', async ({ factory }) => {
  const renderer = factory(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render([
    '<span data-probe="yes">text</span>',
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)></svg>',
    '[bad](javascript:alert(1))',
    '[vb](vbscript:msgbox(1))',
    '![svg](data:image/svg+xml;base64,PHN2Zz4=)',
  ].join('\n\n'))
  const tags = elements(html)
  expect(tags.some((node) => node.attribs['data-probe'] === 'yes')).toBe(false)
  expect(tags.some((node) => ['script', 'svg', 'iframe'].includes(node.name))).toBe(false)
  expect(tags.some((node) => Object.keys(node.attribs).some((k) => k.toLowerCase().startsWith('on')))).toBe(false)
  expect(tags.some((node) => (node.attribs.href ?? '').startsWith('javascript:'))).toBe(false)
  expect(tags.some((node) => (node.attribs.href ?? '').startsWith('vbscript:'))).toBe(false)
  expect(tags.some((node) => (node.attribs.src ?? '').startsWith('data:image/svg+xml'))).toBe(false)
  expect(html).toContain('text')
})

it('rejects path traversal in app:// and fid: links for useMarkdown', async () => {
  const key = ref<Uint8Array | null>(new Uint8Array([1, 2]))
  const renderer = useMarkdown(ref({ appDir: '/library' }), key)
  const html = await renderer.render(
    '[a](app://../secret.txt) [b](app://notes/%2e%2e/secret.txt) [c](app:///etc/passwd) ![d](fid:../secret) ![e](fid:a/b)',
  )
  const tags = elements(html)
  expect(getFileUrlByPath).not.toHaveBeenCalled()
  expect(tags.every((node) => !node.attribs.href && !node.attribs.src)).toBe(true)
})

it('disables internal app:// and fid: rewriting in useSafeMarkdown', async () => {
  const key = ref<Uint8Array | null>(new Uint8Array([1, 2]))
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), key)
  const html = await renderer.render([
    '[Note](app://notes/one.md)',
    '![Image](fid:photo)',
    '[Web](https://plainapp.app)',
  ].join('\n\n'))
  const tags = elements(html)
  expect(getFileUrlByPath).not.toHaveBeenCalled()
  expect(tags.find((node) => node.name === 'img')?.attribs.src).toBeUndefined()
  expect(tags.filter((node) => node.name === 'a').map((node) => node.attribs.href)).toEqual([undefined, 'https://plainapp.app'])
})

it('preserves inline and display math in safe Markdown', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render('Inline $x^2$.\n\n$$\\frac{1}{2}$$')
  const classes = elements(html).flatMap((node) => (node.attribs.class ?? '').split(' '))
  expect(classes).toContain('katex')
  expect(classes).toContain('katex-display')
})

it('escapes math equation labels and preserves literal replacement markers', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render('> $$x\n> +y$$ (<img/onerror=probe>)\n\n$$z$$ (tag$&)')
  const tags = elements(html)
  expect(tags.filter((node) => node.name === 'section' && node.attribs.class === 'eqno')).toHaveLength(2)
  expect(tags.some((node) => node.name === 'img')).toBe(false)
  expect(html).toContain('&lt;img/onerror=probe&gt;')
  expect(html).toContain('tag$&amp;')
})

it('renders invalid formulas without throwing or dropping the remaining text', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render('$\\unknownSecurityCommand{x}$\n\nStill readable.')
  expect(html).toContain('unknownSecurityCommand')
  expect(html).toContain('Still readable.')
})

it('preserves code highlighting without interpreting the code as HTML', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render('```typescript\nconst text = "<script>probe()</script>"\n```')
  expect(html).toContain('md-tok-keyword')
  expect(elements(html).some((node) => node.name === 'script')).toBe(false)
})

it('rejects JavaScript links while preserving ordinary external links', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render('[Blocked](javascript:probe())\n\n[Allowed](https://example.test/note)')
  const links = elements(html).filter((node) => node.name === 'a')
  expect(links.map((node) => node.attribs.href)).toEqual(['https://example.test/note'])
  expect(getFileUrlByPath).not.toHaveBeenCalled()
})

it('keeps math trust disabled when the options prototype is polluted', async () => {
  const renderer = useSafeMarkdown(ref({ appDir: '/library' }), ref(null))
  const original = Object.getOwnPropertyDescriptor(Object.prototype, 'trust')
  let html: string
  Object.defineProperty(Object.prototype, 'trust', { value: true, writable: true, configurable: true })
  try {
    html = await renderer.render('Before $\\href{javascript:dependencyProbe()}{Open}$ after')
  } finally {
    if (original) Object.defineProperty(Object.prototype, 'trust', original)
    else delete (Object.prototype as { trust?: unknown }).trust
  }
  expect(elements(html).some((node) => node.attribs.href?.startsWith('javascript:'))).toBe(false)
  expect(html).toContain('Before')
  expect(html).toContain('after')
})

it('rejects carriage returns in serialized Vue attribute names', async () => {
  const app = createSSRApp({
    render: () => h('div', { 'data-note': 'kept', 'data-probe\ronpointerenter': 'dependencyProbe()' }, 'Text'),
  })
  const html = await renderToString(app)
  const div = elements(html).find((node) => node.name === 'div')
  expect(div?.attribs['data-note']).toBe('kept')
  expect(div?.attribs).not.toHaveProperty('onpointerenter')
  expect(html).toContain('Text')
})

it('neutralizes iframe srcdoc in escaped translation HTML', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    escapeParameter: true,
    messages: { en: { message: 'Before <iframe srcdoc="{content}"></iframe> after' } },
  })
  const html = i18n.global.t('message', { content: '<img src=x onerror="dependencyProbe()">' })
  expect(elements(html).some((node) => node.name === 'iframe' && Object.hasOwn(node.attribs, 'srcdoc'))).toBe(false)
  expect(html).toContain('Before')
  expect(html).toContain('after')
})

it('preserves translated interpolation and locale fallback', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'fr',
    fallbackLocale: 'en',
    messages: { en: { shared: 'Count: {count}' }, fr: { title: 'Bonjour {name}' } },
  })
  expect(i18n.global.t('title', { name: 'Reader' })).toBe('Bonjour Reader')
  expect(i18n.global.t('shared', { count: 3 })).toBe('Count: 3')
})

it('renders video controls only for resolved note media and keeps safe Markdown isolated', async () => {
  const args = [ref({ appDir: '/library' }), ref(null)] as const
  const source = '![video](fid:clip.mp4)\n\n![Demo](https://example.org/demo.MOV?t=1)\n\n![video](fid:../clip.mp4)'
  const videos = elements(await useMarkdown(...args).render(source)).filter(node => node.name === 'video')
  expect(videos.map(node => node.attribs.src)).toEqual(['/resource?path=fid%3Aclip.mp4', 'https://example.org/demo.MOV?t=1'])
  expect(videos[0].attribs).toMatchObject({ controls: '', playsinline: '', preload: 'metadata' })
  expect(await useSafeMarkdown(...args).render(source)).not.toContain('<video')
})

it('applies note media widths without accepting arbitrary HTML attributes or CSS', async () => {
  const renderer = useMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render([
    '![video](fid:clip.mp4){width=60%}',
    '![photo](fid:photo.jpg "Title"){width=45%}',
    '<img src="fid:old.png" width="70%" alt="old" />',
    '<img src="fid:bad.png" onerror="bad()" />',
    '![photo](fid:test.jpg "width=99%;color:red")',
  ].join('\n\n'))
  const media = elements(html).filter(el => ['img', 'video'].includes(el.name))
  expect(media).toHaveLength(4)
  expect(media[0].attribs.style).toContain('width:60%')
  expect(media[1].attribs).toMatchObject({ title: 'Title', style: expect.stringContaining('width:45%') })
  expect(media[2].attribs).toMatchObject({ width: '70%', alt: 'old', src: '/resource?path=fid%3Aold.png' })
  expect(media[3].attribs.style).toBeUndefined()
})

it('renders only supported HTML media with resolved sources, preserving adjacent text and code', async () => {
  const args = [ref({ appDir: '/library' }), ref(null)] as const
  const tag = '<video src="fid:clip.mp4" width="40%" controls></video>'
  const source = [
    'before ' + tag + ' after',
    '<video controls src="https://example.org/stream?a=1&amp;b=2"></video>',
    '<video src="fid:../bad.mp4" controls></video>',
    '<video src="javascript:alert(1)" controls></video>',
    '<video src="fid:bad.mp4" onplay="oops()" controls></video>',
    '`' + tag + '`',
    '~~~\n' + tag + '\n~~~',
  ].join('\n\n')
  const html = await useMarkdown(...args).render(source)
  const videos = elements(html).filter(node => node.name === 'video')
  expect(videos).toHaveLength(2)
  expect(videos[0].attribs).toMatchObject({ src: '/resource?path=fid%3Aclip.mp4', controls: '', width: '40%' })
  expect(videos[1].attribs.src).toBe('https://example.org/stream?a=1&b=2')
  expect(html).toContain('</video> after')
  expect(await useSafeMarkdown(...args).render(source)).not.toContain('<video')
})

it('only consumes valid adjacent brace widths, leaving Markdown titles and code intact', async () => {
  const renderer = useMarkdown(ref({ appDir: '/library' }), ref(null))
  const html = await renderer.render([
    '![video](fid:xxx.mp4){width=40%}after',
    '![video](fid:xxx.mp4 "width=40%")',
    '![a](fid:a.png){width=101%}',
    '![a](fid:a.png) {width=50%}',
    '`![video](fid:xxx.mp4){width=40%}`',
  ].join('\n\n'))
  const videos = elements(html).filter(node => node.name === 'video')
  expect(videos).toHaveLength(2)
  expect(videos[0].attribs.width).toBe('40%')
  expect(videos[1].attribs.title).toBe('width=40%')
  expect(videos[1].attribs.style).toBeUndefined()
  expect(html).toContain('</video>after')
  expect(html).toContain('{width=101%}')
  expect(html).toContain(' {width=50%}')
  expect(html).toContain('<code>![video](fid:xxx.mp4){width=40%}</code>')
})
