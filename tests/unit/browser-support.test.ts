import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8')
const script = readFileSync(new URL('../../public/browser-init.js', import.meta.url), 'utf8')

function warningFromEntry() {
  const warning = html.match(/<div id="browser-issue"([^>]*)>([^<]*)<\/div>/)
  if (!warning) throw new Error('Missing browser warning')
  return { hidden: /\bhidden\b/.test(warning[1]), textContent: warning[2], style: { display: '' } }
}

it('hides the warning before the browser bootstrap script runs', () => {
  expect(warningFromEntry().hidden).toBe(true)
})

it.each([
  [true, 'en-US', true, 'Your browser is not supported or up-to-date. Please try updating it.'],
  [false, 'en-US', false, 'Your browser is not supported or up-to-date. Please try updating it.'],
  [false, 'zh-CN', false, '您的浏览器不支持或者版本过低，请尝试更新。'],
])('sets warning visibility for support=%s and locale=%s', (supported, language, hidden, textContent) => {
  const warning = warningFromEntry()
  runInNewContext(script, {
    window: supported ? { customElements: {} } : {},
    navigator: { language },
    document: {
      getElementById: (id: string) => (id === 'browser-issue' ? warning : null),
      addEventListener: vi.fn(),
    },
  })
  expect(warning.hidden || warning.style.display === 'none').toBe(hidden)
  expect(warning.textContent).toBe(textContent)
})
