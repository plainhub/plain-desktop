import { matchLocale } from '@/lib/locale'

export interface CaptureMessages {
  a11y: {
    toolbar: string
    annotationTools: string
    history: string
    colors: string
    strokeWidth: string
    actions: string
    capturedScreen: string
    annotations: string
    resizeSelection: string
    annotationText: string
    color: string
    strokeWidthOption: string
  }
  instruction: { title: string; select: string }
  tools: {
    select: string
    rectangle: string
    ellipse: string
    arrow: string
    pen: string
    text: string
    mosaic: string
  }
  actions: {
    undo: string
    redo: string
    save: string
    cancel: string
    confirm: string
  }
  status: {
    saving: string
    copying: string
    sending: string
    canceling: string
  }
  errors: {
    saveFailed: string
    copyFailed: string
    sendFailed: string
    cancelFailed: string
  }
}

export interface CaptureUiMessages {
  menuA11y: string
  shortcutSettings: string
  openPermissionSettings: string
  shortcutCurrent: string
  shortcutRecording: string
  shortcutRecordHint: string
  shortcutInvalidKey: string
  shortcutConflictHint: string
  shortcutReset: string
  shortcutSave: string
  shortcutSaveFailed: string
}

export interface CaptureLocaleModule {
  screen_capture: { ui: CaptureUiMessages }
}

export const CAPTURE_LOCALE_CODES = ['ar', 'bn', 'de', 'en-US', 'es', 'fr', 'hi', 'it', 'ja', 'ko', 'nl', 'pt', 'ru', 'ta', 'tr', 'vi', 'zh-CN', 'zh-TW'] as const

const localeModules = import.meta.glob<CaptureMessages>('./locales/*.ts', {
  eager: true,
  import: 'default',
})

const messagesByLocale = Object.fromEntries(
  Object.entries(localeModules).map(([path, module]) => {
    const code = path.match(/\/locales\/([^/]+)\.ts$/)?.[1]
    if (!code) throw new Error(`unexpected capture locale path: ${path}`)
    return [code, module]
  })
) as Record<string, CaptureMessages>

export const defaultCaptureMessages = messagesByLocale['en-US']!

export function captureMessagesForLanguages(languages: readonly string[]): CaptureMessages {
  for (const language of languages) {
    const locale = matchLocale(language, CAPTURE_LOCALE_CODES)
    if (locale) return messagesByLocale[locale] ?? defaultCaptureMessages
  }
  return defaultCaptureMessages
}

export function formatCaptureMessage(message: string, values: Readonly<Record<string, string | number>>): string {
  return message.replace(/\{([^}]+)\}/g, (placeholder, key: string) => (Object.hasOwn(values, key) ? String(values[key]) : placeholder))
}
