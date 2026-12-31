import { installNativeReload } from './lib/api/native-invoke'
import { nativeViewScope } from './lib/api/native-client'

void (async () => {
  if (__IS_TAURI__) {
    installNativeReload()
    await nativeViewScope()
  }
  const { bootstrapFullApp } = await import('./bootstrap/full-app')
  await bootstrapFullApp()
})().catch(error => console.error('application bootstrap failed', error))
