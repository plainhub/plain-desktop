import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { useMarkdown, useSafeMarkdown } from '@/hooks/markdown'
import { renderChatMarkdown } from '@/lib/chat/chat-markdown'
import { findHeadingAnchor } from '@/lib/markdown-headings'

vi.mock('@/lib/api/file', () => ({ getFileUrlByPath: vi.fn() }))

describe('Markdown formatting and heading anchors', () => {
  const source = 'x<sup>2</sup> and H<sub>2</sub>O <sup>[2](https://example.org/paper.pdf)</sup>'
  it.each([useMarkdown, useSafeMarkdown])('renders superscripts and subscripts with Markdown links inside', async (renderer) => {
    const html = await renderer(ref({ appDir: '' }), ref(null)).render(source)
    expect(html).toContain('x<sup>2</sup>')
    expect(html).toContain('H<sub>2</sub>O')
    expect(html).toContain('<sup><a href="https://example.org/paper.pdf">2</a></sup>')
  })

  it('preserves escapes, code examples and the raw HTML restriction', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('`<sup>2</sup>`\n\n\\<sup>3\\</sup>\n\n<sup class="unsafe">4</sup>\n\n<script>bad()</script>')
    expect(html).toContain('<code>&lt;sup&gt;2&lt;/sup&gt;</code>')
    expect(html).toContain('&lt;sup&gt;3&lt;/sup&gt;')
    expect(html).not.toContain('<sup class=')
    expect(html).not.toContain('<script>')
    expect(renderChatMarkdown('<sup>[2](https://example.org/paper.pdf)</sup>')).toContain('<sup><a href="https://example.org/paper.pdf">2</a></sup>')
  })

  it('resolves exact and legacy anchors from the actual reading headings', async () => {
    const text = '# [A](https://example.org)\n\n# A\n\n# A-1\n\n```md\n# fake\n```\n\n## 点 & 叉'
    const html = await useMarkdown(ref({ appDir: '' }), ref(null)).render(text)
    const headings = [...html.matchAll(/<h[1-6] id="([^"]+)">/g)].map((match, index) => ({ id: match[1], index }))
    expect(findHeadingAnchor(headings, '#a')?.index).toBe(0)
    expect(findHeadingAnchor(headings, '#a-1')?.index).toBe(1)
    expect(findHeadingAnchor(headings, '#a-1-1')?.index).toBe(2)
    expect(findHeadingAnchor(headings, '#%E7%82%B9--%E5%8F%89')?.index).toBe(3)
    expect(findHeadingAnchor(headings, '#点-叉')?.index).toBe(3)
    expect(findHeadingAnchor(headings, '#fake')).toBeUndefined()
    expect(findHeadingAnchor(headings, '#%ZZ')).toBeUndefined()
  })

  it('preserves each space after punctuation removal, as GitHub does, and avoids duplicate IDs', async () => {
    const { render } = useMarkdown(ref({ appDir: '' }), ref(null))
    const html = await render('## 点 & 叉\n\n## 向下取整和向上取整（floor & ceiling）\n\n#### 与（conjunction） & 或（disjunction）\n\n## A_B\n\n## Repeat\n\n## Repeat\n\n## Repeat-1\n\n## Repeat')
    for (const id of ['点--叉', '向下取整和向上取整floor--ceiling', '与conjunction--或disjunction', 'a_b', 'repeat', 'repeat-1', 'repeat-1-1', 'repeat-2']) {
      expect(html).toContain('id="' + id + '"')
    }
    expect(new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])).size).toBe(8)
  })
})
