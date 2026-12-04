const windowsDrivePath = /^[a-z]:[/\\]/i
const windowsSharePath = /^(?:\\\\|\/\/)[^\\/]+[\\/][^\\/]+/

function isWindowsPath(path: string) {
  return windowsDrivePath.test(path) || windowsSharePath.test(path)
}

function lastSeparator(path: string) {
  const slash = path.lastIndexOf('/')
  return isWindowsPath(path) ? Math.max(slash, path.lastIndexOf('\\')) : slash
}

export function getFileName(path: string | undefined | null) {
  return path ? path.slice(lastSeparator(path) + 1) : ''
}

export function getDirFromPath(path: string) {
  const index = lastSeparator(path)
  if (index === -1) return ''
  if (index === 0 || (index === 2 && windowsDrivePath.test(path))) return path.slice(0, index + 1)
  return path.slice(0, index)
}

export function joinPath(dir: string, relative: string) {
  const separator = isWindowsPath(dir) && dir.includes('\\') ? '\\' : '/'
  const boundary = dir.endsWith('/') || dir.endsWith(separator) ? '' : separator
  return dir + boundary + relative.replaceAll('/', separator)
}

export function normalizeDirectoryPath(path: string): string {
  if (windowsDrivePath.test(path)) {
    const rest = path.slice(2).replace(/[/\\]+/g, '/').replace(/\/$/, '')
    return path[0].toUpperCase() + ':' + (rest || '/')
  }
  if (windowsSharePath.test(path)) return '//' + path.slice(2).replace(/[/\\]+/g, '/').replace(/\/$/, '')
  return path.replace(/\/+$/, '') || (path.startsWith('/') ? '/' : '')
}

export function directoryPathKey(path: string | null | undefined): string {
  const normal = normalizeDirectoryPath(path ?? '')
  return isWindowsPath(normal) ? normal.toLowerCase() : normal
}

export function directoryWithinRoot(path: string, root: string): boolean {
  const candidate = directoryPathKey(path)
  const base = directoryPathKey(root)
  if (base === '/' && windowsSharePath.test(candidate)) return false
  if (!(base.startsWith('/') || windowsDrivePath.test(base))) return false
  if (/(^|\/)\.{1,2}(\/|$)/.test(candidate)) return false
  return candidate === base || candidate.startsWith(base.endsWith('/') ? base : base + '/')
}

export function findDirectoryVolume<T extends { mountPoint?: string | null }>(path: string, volumes: readonly T[]): (T & { mountPoint: string }) | undefined {
  let best: (T & { mountPoint: string }) | undefined
  let longest = 0
  for (const volume of volumes) {
    const { mountPoint } = volume
    if (!mountPoint) continue
    const root = normalizeDirectoryPath(mountPoint)
    if (root.length > longest && directoryWithinRoot(path, root)) {
      best = { ...volume, mountPoint }
      longest = root.length
    }
  }
  return best
}
