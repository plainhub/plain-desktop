import { createI18n } from 'vue-i18n'
import { expect, it, vi } from 'vitest'

const readPreference = vi.hoisted(() => vi.fn(() => 'ar'))
vi.mock('@/lib/prefs/appearance', () => ({ get: readPreference }))

const referenceModules = import.meta.glob<Record<string, unknown>>(
  '../../src/locales/en-US/*.ts', { eager: true, import: 'default' },
)
const localeModules = import.meta.glob<Record<string, unknown>>(
  ['../../src/locales/*/*.ts', '!../../src/locales/*/index.ts'], { eager: true, import: 'default' },
)
const captureModules = import.meta.glob<Record<string, unknown>>(
  '../../src/views/screen-capture/locales/*.ts', { eager: true, import: 'default' },
)
function leaves(object: Record<string, unknown>, prefix = ''): [string, string][] {
  return Object.entries(object).flatMap(([key, value]) => typeof value === 'string'
    ? [[prefix + key, value]]
    : leaves(value as Record<string, unknown>, prefix + key + '.'))
}

const slots = (text: string) => [...new Set(text.match(/\{[\w-]+\}/g))].sort()

it('loads Arabic from the current appearance preference and exposes it in the language menu', async () => {
  const { i18n, loadLocaleMessages, syncLocaleFromPrefs, SUPPORTED_LOCALES } = await import('@/plugins/i18n')
  expect(SUPPORTED_LOCALES).toContainEqual({ code: 'ar', name: 'العربية' })
  expect(syncLocaleFromPrefs()).toBe('ar')
  await loadLocaleMessages('ar')
  expect(i18n.global.t('page_title.docs')).toMatch(/\p{Script=Arabic}/u)
  expect(i18n.global.t('moved_to_folder', { folder: 'Photos' })).toBe('تم النقل إلى Photos')

  const { format, getMessages, setLocale } = await import('@/lib/timeago')
  await setLocale('ar')
  const timeago = getMessages('ar')!
  expect(format(new Date(0), 'ar', timeago, { relativeDate: new Date(120_000), style: 'long' })).toBe('مضت دقائق: 2')
})

it('keeps Arabic sections and interpolation placeholders aligned with English', () => {
  const { rt } = createI18n({ legacy: false, locale: 'ar' }).global
  for (const [path, source] of Object.entries(referenceModules)) {
    if (path.endsWith('/index.ts')) continue
    const target = localeModules[path.replace('/en-US/', '/ar/')]
    expect(target, path).toBeDefined()
    const translated = new Map(leaves(target!))
    const expected = leaves(source)
    expect([...translated.keys()], path).toEqual(expected.map(([key]) => key))
    for (const [key, text] of expected) {
      const value = translated.get(key)!
      expect(value.length, path + ':' + key).toBeGreaterThan(0)
      expect(slots(value), path + ':' + key).toEqual(slots(text))
      const arguments_ = Object.fromEntries(slots(value).map(slot => [slot.slice(1, -1), 'sample']))
      expect(rt(value, arguments_), path + ':' + key).toBe(value.replace(/\{[\w-]+\}/g, 'sample'))
    }
  }
})

it('has nonempty translations for every English resource in every supported locale', async () => {
  const { SUPPORTED_LOCALES } = await import('@/plugins/i18n')
  for (const { code } of SUPPORTED_LOCALES) {
    for (const [path, source] of Object.entries(referenceModules)) {
      if (path.endsWith('/index.ts')) continue
      const target = localeModules[path.replace('/en-US/', `/${code}/`)]
      expect(target, code + ':' + path).toBeDefined()
      const translated = new Map(leaves(target!))
      const missing = leaves(source).filter(([key, text]) =>
        !translated.has(key) || (text.trim() && !translated.get(key)!.trim()),
      ).map(([key]) => key)
      expect(missing, code + ':' + path).toEqual([])
      const placeholders = leaves(source).filter(([key, text]) =>
        slots(translated.get(key)!).join('|') !== slots(text).join('|'),
      ).map(([key]) => key)
      expect(placeholders, code + ':' + path).toEqual([])
    }
  }
})

it('loads all supported languages in the capture window, including Arabic', async () => {
  const { SUPPORTED_LOCALES } = await import('@/plugins/i18n')
  const { CAPTURE_LOCALE_CODES, captureMessagesForLanguages } = await import('@/views/screen-capture/capture-localization')
  expect([...CAPTURE_LOCALE_CODES].sort()).toEqual(SUPPORTED_LOCALES.map(locale => locale.code).sort())
  const prefix = '../../src/views/screen-capture/locales/'
  const reference = leaves(captureModules[prefix + 'en-US.ts']!)
  for (const code of CAPTURE_LOCALE_CODES) {
    const target = captureModules[prefix + code + '.ts']
    expect(target, code).toBeDefined()
    const translated = new Map(leaves(target!))
    expect([...translated.keys()].sort(), code).toEqual(reference.map(([key]) => key).sort())
    for (const [key, text] of reference) {
      const value = translated.get(key)!
      expect(value.trim(), code + ':' + key).not.toBe('')
      expect(slots(value), code + ':' + key).toEqual(slots(text))
    }
    expect(captureMessagesForLanguages([code]), code).toEqual(target)
  }
  expect(captureMessagesForLanguages(['ar-EG']).actions.save).toBe('حفظ')
})
