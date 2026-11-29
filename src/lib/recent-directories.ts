import { directoryPathKey, normalizeDirectoryPath } from './directory-picker-path'

export const recentDirectoryLimit = 8

export function promoteDirectory<T>(recent: T[], value: T, previousIndex: number): T[] {
  return [value, ...recent.filter((_, index) => index !== previousIndex)].slice(0, recentDirectoryLimit)
}

export function addRecentDirectory(recent: string[], path: string): string[] {
  const normalized = normalizeDirectoryPath(path)
  if (!normalized) return recent.slice(0, recentDirectoryLimit)
  const key = directoryPathKey(normalized)
  return promoteDirectory(recent, normalized, recent.findIndex(item => directoryPathKey(item) === key))
}
