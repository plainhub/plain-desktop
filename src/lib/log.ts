export const isLogEnabled = () => typeof window !== 'undefined' && window.__PLAIN_LOG__ === true

export function debugLog(...args: unknown[]) {
  if (isLogEnabled()) console.log(...args)
}
