/** Match a system language to a locale for which the caller has translations. */
export function matchLocale(language: string, codes: readonly string[]): string | undefined {
  const normalized = language.replaceAll('_', '-').toLowerCase()
  const exact = codes.find(code => code.toLowerCase() === normalized)
  if (exact) return exact

  const [base, variant = ''] = normalized.split('-')
  if (base === 'zh') {
    const traditional = ['hant', 'hk', 'mo', 'tw'].includes(variant)
    return codes.find(code => code === (traditional ? 'zh-TW' : 'zh-CN'))
  }

  return codes.find(code => code.toLowerCase().split('-')[0] === base)
}

/** Saved preferences use canonical application locale codes, not system aliases. */
export function resolveLocale(saved: string, language: string, codes: readonly string[]): string | undefined {
  return codes.includes(saved) ? saved : matchLocale(language, codes)
}
