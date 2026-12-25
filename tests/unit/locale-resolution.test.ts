import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { captureMessagesForLanguages } from '@/views/screen-capture/capture-localization'

const preference = vi.hoisted(() => ({ locale: undefined as string | undefined }))
vi.mock('@/lib/prefs/appearance', () => ({
  get: (_key: string, fallback: string) => preference.locale ?? fallback,
}))

beforeEach(() => {
  vi.resetModules()
  preference.locale = undefined
})

afterEach(() => {
  vi.unstubAllGlobals()
})

const systemLanguages = [
  ['zh-HK', 'zh-TW'],
  ['zh-MO', 'zh-TW'],
  ['zh-Hant', 'zh-TW'],
  ['zh-Hant-TW', 'zh-TW'],
  ['zh-TW', 'zh-TW'],
  ['zh_Hant_TW', 'zh-TW'],
  ['zh-Hans', 'zh-CN'],
  ['zh-Hans-HK', 'zh-CN'],
  ['zh-CN', 'zh-CN'],
  ['zh', 'zh-CN'],
  ['fr-CA', 'fr'],
  ['ar-EG', 'ar'],
  ['en-GB', 'en-US'],
  ['xx-YY', 'en-US'],
] as const

it.each(systemLanguages)('uses the same translations at cold start and in capture for %s', async (language, expected) => {
  vi.stubGlobal('navigator', { language })
  const { i18n, syncLocaleFromPrefs } = await import('@/plugins/i18n')
  expect(i18n.global.locale.value).toBe(expected)
  expect(syncLocaleFromPrefs()).toBe(expected)
  expect(captureMessagesForLanguages([language])).toBe(captureMessagesForLanguages([expected]))
})

it.each([
  ['zh-CN', 'zh-HK', 'zh-CN'],
  ['zh-TW', 'zh-Hans', 'zh-TW'],
  ['de', 'zh-Hant', 'de'],
  ['en-US', 'zh-HK', 'en-US'],
  ['zh-HK', 'zh-Hans', 'zh-CN'],
  ['unsupported', 'xx-YY', 'en-US'],
])('honors only an exact supported saved locale (%s) over the system language %s', async (saved, language, expected) => {
  preference.locale = saved
  vi.stubGlobal('navigator', { language })
  const { i18n, syncLocaleFromPrefs } = await import('@/plugins/i18n')
  expect(i18n.global.locale.value).toBe(expected)
  expect(syncLocaleFromPrefs()).toBe(expected)
})

it('keeps the detected locale until a supported saved locale becomes available', async () => {
  vi.stubGlobal('navigator', { language: 'zh-HK' })
  const { i18n, syncLocaleFromPrefs } = await import('@/plugins/i18n')
  preference.locale = 'zh-Hans'
  expect(syncLocaleFromPrefs()).toBe('zh-TW')
  preference.locale = 'fr'
  expect(syncLocaleFromPrefs()).toBe('fr')
  expect(i18n.global.locale.value).toBe('fr')
})

it.each([
  ['zh-HK', '檔案'],
  ['zh-Hans', '文件'],
])('loads the matching main translation bundle for %s', async (language, expected) => {
  vi.stubGlobal('navigator', { language })
  const { i18n, loadLocaleMessages, syncLocaleFromPrefs } = await import('@/plugins/i18n')
  await loadLocaleMessages(syncLocaleFromPrefs())
  expect(i18n.global.t('page_title.files')).toBe(expected)
})

it('tries the next system language for capture if the first is unsupported', () => {
  expect(captureMessagesForLanguages(['xx-YY', 'zh-HK'])).toBe(captureMessagesForLanguages(['zh-TW']))
})

it.each([
  [undefined, 'zh-HK', '2分鐘前'],
  [undefined, 'zh-Hans', '2分钟前'],
  ['zh-CN', 'zh-HK', '2分钟前'],
  ['zh-TW', 'zh-Hans', '2分鐘前'],
  ['zh-HK', 'zh-Hans', '2分钟前'],
  [undefined, 'xx-YY', '2 minutes ago'],
])('uses the main locale’s relative-time messages for saved=%s system=%s', async (saved, language, expected) => {
  preference.locale = saved
  vi.stubGlobal('navigator', { language })
  const { syncLocaleFromPrefs } = await import('@/plugins/i18n')
  const { setLocale } = await import('@/lib/timeago')
  const { formatTimeAgo } = await import('@/lib/format')
  await setLocale(syncLocaleFromPrefs())
  const date = new Date(Date.now() - 125_000).toISOString()
  expect(formatTimeAgo(date, 'long')).toBe(expected)
})

it('preserves regional formatting for absolute dates', async () => {
  vi.stubGlobal('navigator', { language: 'zh-HK' })
  const { formatDate } = await import('@/lib/format')
  const date = '2026-12-25T08:00:00Z'
  expect(formatDate(date)).toBe(new Intl.DateTimeFormat('zh-HK').format(new Date(date)))
})
