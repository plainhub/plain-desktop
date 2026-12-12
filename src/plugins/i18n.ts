import { createI18n } from 'vue-i18n'
import { watch } from 'vue'
import { get as prefsGet } from '@/lib/prefs/appearance'
import en_US from '@/locales/en-US'

const FALLBACK_LOCALE: string = 'en-US'

const lazyLocaleLoaders = import.meta.glob<{ default: Record<string, unknown> }>([
  '/src/locales/*/index.ts', '!/src/locales/en-US/index.ts',
])

function localeLoader(code: string) {
  return lazyLocaleLoaders[`/src/locales/${code}/index.ts`]
}

export const SUPPORTED_LOCALES: Array<{ code: string; name: string }> = [
  { code: 'en-US', name: 'English' },
  { code: 'zh-CN', name: '简体中文' },
  { code: 'zh-TW', name: '繁体中文' },
  { code: 'es', name: 'español' },
  { code: 'ja', name: '日本語' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'it', name: 'italiano' },
  { code: 'hi', name: 'हिन्दी' },
  { code: 'fr', name: 'français' },
  { code: 'ru', name: 'русский язык' },
  { code: 'bn', name: 'বাংলা' },
  { code: 'de', name: 'Deutsch' },
  { code: 'pt', name: 'Português' },
  { code: 'ta', name: 'தமிழ்' },
  { code: 'ko', name: '한국어' },
  { code: 'tr', name: 'Türkçe' },
  { code: 'vi', name: 'Tiếng Việt' },
  { code: 'ar', name: 'العربية' },
].filter((l) => l.code === FALLBACK_LOCALE || localeLoader(l.code))

const localeCodes = new Set(SUPPORTED_LOCALES.map(locale => locale.code))

const initialLocale = (() => {
  const persisted = prefsGet('locale', '')
  if (persisted && localeCodes.has(persisted)) return persisted
  const nav = typeof navigator !== 'undefined' ? navigator.language : ''
  if (localeCodes.has(nav)) return nav
  const base = nav.split('-')[0]?.toLowerCase()
  return base && localeCodes.has(base) ? base : FALLBACK_LOCALE
})()

export const i18n = createI18n({
  legacy: false,
  locale: initialLocale,
  fallbackLocale: FALLBACK_LOCALE,
  messages: {
    [FALLBACK_LOCALE]: en_US,
  },
})

if (typeof document !== 'undefined') {
  watch(i18n.global.locale, (locale) => { document.documentElement.lang = locale }, { immediate: true })
}

const loadedLocales = new Set<string>([FALLBACK_LOCALE])

const inflightLoaders = new Map<string, Promise<Record<string, unknown>>>()

export async function loadLocaleMessages(locale: string): Promise<Record<string, unknown>> {
  if (loadedLocales.has(locale)) {
    return (i18n.global.getLocaleMessage(locale) as Record<string, unknown>) ?? {}
  }
  const existing = inflightLoaders.get(locale)
  if (existing) return existing

  const loader = localeLoader(locale)
  if (!loader) {
    console.warn(`[i18n] no chunk registered for locale "${locale}"`)
    return {}
  }

  const promise = loader()
    .then((mod) => {
      const messages = mod.default ?? {}
      i18n.global.setLocaleMessage(locale, messages)
      loadedLocales.add(locale)
      return messages
    })
    .catch((err) => {
      console.error(`[i18n] failed to load locale "${locale}"`, err)
      return {}
    })
    .finally(() => {
      inflightLoaders.delete(locale)
    })

  inflightLoaders.set(locale, promise)
  return promise
}

export function isLocaleLoaded(locale: string): boolean {
  return loadedLocales.has(locale)
}

export function syncLocaleFromPrefs(): string {
  const persisted = prefsGet('locale', '')
  if (persisted && localeCodes.has(persisted)) {
    if (i18n.global.locale.value !== persisted) {
      i18n.global.locale.value = persisted
    }
  }
  return i18n.global.locale.value
}

export default i18n
