export function isTauriBuildMode(mode: string, configuredAppMode?: string): boolean {
  return mode === 'tauri' || mode === 'tauri-capture' || configuredAppMode === 'tauri'
}
