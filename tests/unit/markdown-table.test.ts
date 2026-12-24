import { compile } from 'sass'
import { expect, it } from 'vitest'

it('renders a continuous rounded outer border around Markdown tables', () => {
  const css = compile('src/styles/_markdown.scss').css
  const table = css.match(/\.md-container table \{([^}]+)\}/)![1]
  expect(table).toContain('border-collapse: separate')
  expect(table).toContain('border-radius: 8px')
  expect(table).toContain('border: 1px solid var(--md-sys-color-outline-variant)')
  expect(table).toContain('overflow: auto')

  // Inner grid lines live on the cells; the outer frame is the table border.
  const cells = css.match(/\.md-container table th,\s*\.md-container table td \{([^}]+)\}/)![1]
  expect(cells).toContain('border-left: 1px solid var(--md-sys-color-outline-variant)')
  expect(cells).toContain('border-top: 1px solid var(--md-sys-color-outline-variant)')
  expect(css).toMatch(/\.md-container table tr > :first-child \{\s*border-left: 0;/)
  expect(css).toMatch(/\.md-container table > :first-child tr:first-child > \* \{\s*border-top: 0;/)
})
