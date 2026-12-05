import { expect, it } from 'vitest'

const locales = import.meta.glob<{ default: { directory_search_hint?: string; page_title: { docs?: string } } }>('../../src/locales/*/common.ts')

it.each(Object.entries(locales))('defines localized document and folder search labels in %s', async (path, load) => {
  const { default: messages } = await load()
  const title = messages.page_title.docs
  expect(title?.trim()).toBeTruthy()
  const hint = messages.directory_search_hint
  expect(hint?.trim()).toBeTruthy()
  if (!path.includes('/en-US/')) {
    expect(title).not.toBe('Docs')
    expect(hint).not.toBe('Search this directory and its subdirectories')
  }
})
