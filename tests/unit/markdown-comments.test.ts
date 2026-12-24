import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useMarkdown, useSafeMarkdown } from '@/hooks/markdown'
import { renderChatMarkdown } from '@/lib/chat/chat-markdown'

vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: vi.fn() }))

describe('Markdown HTML comments', () => {
  const source = '![equals1](http://latex.codecogs.com/svg.latex?x%20%3A%3D%202kj)\n\n<!-- x := 2kj -->\n\nNext paragraph.'
  it.each([useMarkdown, useSafeMarkdown])('hides the README comment and preserves the original image URL', async (renderer) => {
    const html = await renderer(ref({ appDir: '' }), ref(null)).render(source)
    expect(html).toContain('<img src="http://latex.codecogs.com/svg.latex?x%20%3A%3D%202kj" alt="equals1">')
    expect(html).not.toContain('data-attachment')
    expect(html).not.toContain('x := 2kj')
    expect(html).toContain('<p>Next paragraph.</p>')
  })

  it('supports inline and multiline comments without exposing their contents', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('Before <!-- inline --> after.\n\n<!-- multi\n\nline -->\n\nEnd.')
    expect(html).toContain('<p>Before  after.</p>')
    expect(html).toContain('<p>End.</p>')
    expect(html).not.toContain('inline')
    expect(html).not.toContain('multi')
  })

  it('preserves text immediately following a standalone comment', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('<!-- hidden -->Visible.\n\n<!-- multiple\nlines -->**Bold**')
    expect(html).toContain('<p>Visible.</p>')
    expect(html).toContain('<strong>Bold</strong>')
    expect(html).not.toContain('hidden')
  })

  it('preserves comment examples in code spans, fences, indented code and escapes', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('`<!-- span -->`\n\n```html\n<!-- fence -->\n```\n\n    <!-- indent -->\n\n\\<!-- escape -->')
    expect(html).toContain('span')
    expect(html).toContain('fence')
    expect(html).toContain('indent')
    expect(html).toContain('escape')
  })

  it('does not enable raw HTML or external chat images', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('<!-- hidden -->\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
    expect(html).not.toContain('hidden')
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img ')
    expect(renderChatMarkdown('<!-- hidden -->\n\n' + source)).not.toContain('<img')
    expect(renderChatMarkdown('<!-- hidden -->')).not.toContain('hidden')
  })
})
