import type { TimeagoMessages } from './interface'
import enUSMessages from '@/locales/en-US/timeago'
import { resolveLocale } from '@/lib/locale'

const messages = new Map<string, TimeagoMessages>([['en-US', enUSMessages]])

export function getMessages(locale: string): TimeagoMessages | undefined {
  return messages.get(locale)
}

const timeagoLoaders = import.meta.glob<{ default: TimeagoMessages }>([
  '/src/locales/*/timeago.ts', '!/src/locales/en-US/timeago.ts',
])

const localeCodes = ['en-US', ...Object.keys(timeagoLoaders).map(path => path.split('/')[3]!)]

export function resolveTimeagoLocale(saved: string, language: string): string {
  return resolveLocale(saved, language, localeCodes) ?? 'en-US'
}

const inflight = new Map<string, Promise<void>>()

export function setLocale(locale: string): Promise<void> {
  if (!locale || messages.has(locale)) return Promise.resolve()
  const existing = inflight.get(locale)
  if (existing) return existing
  const load = timeagoLoaders[`/src/locales/${locale}/timeago.ts`]
  if (!load) return Promise.resolve()
  const promise = load()
    .then((mod) => {
      messages.set(locale, mod.default)
    })
    .finally(() => inflight.delete(locale))
  inflight.set(locale, promise)
  return promise
}
