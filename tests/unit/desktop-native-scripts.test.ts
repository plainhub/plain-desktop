import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { expect, it, vi } from 'vitest'

function script(name: string) {
  return readFileSync(new URL(`../../src-tauri/src/commands/${name}.js`, import.meta.url), 'utf8')
}

it('routes only unhandled external link clicks through the scoped opener', () => {
  const invoke = vi.fn()
  const addEventListener = vi.fn()
  class Link {
    target = '_blank'
    href = 'https://example.test/doc'
    protocol = 'https:'
  }
  runInNewContext(script('opener'), {
    window: { addEventListener, __TAURI_INTERNALS__: { invoke } }, HTMLAnchorElement: Link,
  })
  const click = addEventListener.mock.calls[0][1]
  const link = new Link()
  const event = { button: 0, preventDefault: vi.fn(), composedPath: () => [{}, link] }
  click({ ...event, defaultPrevented: true })
  click({ ...event, metaKey: true })
  link.protocol = 'file:'
  click(event)
  link.protocol = 'https:'
  link.target = ''
  click(event)
  expect(invoke).not.toHaveBeenCalled()
  expect(event.preventDefault).not.toHaveBeenCalled()
  click({ ...event, ctrlKey: true })
  expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:opener|open_url', { url: link.href })
  link.target = '_blank'
  click(event)
  expect(event.preventDefault).toHaveBeenCalledTimes(2)
  expect(invoke).toHaveBeenCalledTimes(2)
})

it('keeps notification permission and delivery behind the webview ACL', async () => {
  const invoke = vi.fn().mockRejectedValueOnce(new Error('Denied')).mockResolvedValueOnce('granted')
  const window = { __TAURI_INTERNALS__: { invoke } } as unknown as Window & typeof globalThis
  runInNewContext(script('notification'), { window })
  expect(window.Notification.permission).toBe('default')
  await Promise.resolve()
  expect(window.Notification.permission).toBe('denied')
  await expect(window.Notification.requestPermission()).resolves.toBe('granted')
  expect(window.Notification.permission).toBe('granted')
  new window.Notification('Pair', { body: 'Body', silent: true })
  expect(invoke.mock.calls).toEqual([
    ['plugin:notification|is_permission_granted'],
    ['plugin:notification|request_permission'],
    ['plugin:notification|notify', { options: { title: 'Pair', body: 'Body', silent: true } }],
  ])
})

it('does not let an earlier permission query overwrite an explicit grant', async () => {
  const query = Promise.withResolvers<boolean | null>()
  const invoke = vi.fn().mockReturnValueOnce(query.promise).mockResolvedValueOnce('granted')
  const window = { __TAURI_INTERNALS__: { invoke } } as unknown as Window & typeof globalThis
  runInNewContext(script('notification'), { window })
  await window.Notification.requestPermission()
  query.resolve(false)
  await query.promise
  expect(window.Notification.permission).toBe('granted')
})

it('keeps an undecided native permission distinct from denial without prompting', async () => {
  const invoke = vi.fn().mockResolvedValue(null)
  const window = { __TAURI_INTERNALS__: { invoke } } as unknown as Window & typeof globalThis
  runInNewContext(script('notification'), { window })
  await Promise.resolve()
  expect(window.Notification.permission).toBe('default')
  expect(invoke).toHaveBeenCalledExactlyOnceWith('plugin:notification|is_permission_granted')
})
