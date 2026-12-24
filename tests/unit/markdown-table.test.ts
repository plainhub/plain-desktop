import { compile } from 'sass'
import { expect, it } from 'vitest'

it('shares collapsed cell borders and horizontal scrolling across Markdown tables', () => {
  const css = compile('src/styles/_markdown.scss').css
  const table = css.match(/\.md-container table \{([^}]+)\}/)![1]
  expect(table).toContain('border-collapse: collapse')
  expect(table).toContain('border-radius: 8px')
  expect(table).toContain('overflow: auto')
  const cells = css.match(/\.md-container table th,\s*\.md-container table td \{([^}]+)\}/)![1]
  expect(cells).toContain('border: 1px solid var(--md-sys-color-outline-variant)')
})
