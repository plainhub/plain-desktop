import { compile } from 'sass'
import { expect, it } from 'vitest'

it('renders a continuous rounded outer border around Markdown tables', () => {
  const css = compile('src/styles/_markdown.scss').css
  const table = css.match(/\.md-container table \{([^}]+)\}/)![1]
  expect(table).toContain('border-collapse: separate')
  expect(table).toContain('border-radius: 8px')
  expect(table).toContain('border: 1px solid var(--md-sys-color-outline-variant)')
  expect(table).toContain('overflow: auto')
})
