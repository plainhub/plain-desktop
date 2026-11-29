import { downloadDir } from '@tauri-apps/api/path'
import { shallowRef } from 'vue'
import { nativeGraphql } from '@/lib/api/native-client'
import { GqlError } from '@/lib/api/gql-error'
import { open } from '@/lib/tauri-plugins'

import { addRecentDirectory, recentDirectoryLimit } from './recent-directories'

const key = 'desktop_download_dirs'
export const desktopDirectories = shallowRef<string[]>([])

export async function readDesktopDirectories(): Promise<string[]> {
  const result = await nativeGraphql({ query: 'query($keys:[String!]!){prefs(keys:$keys)}', variables: { keys: [key] } }, 30000)
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  const saved: string[] = result.data.prefs[key] ?? []
  desktopDirectories.value = saved.length ? [...new Set(saved)].slice(0, recentDirectoryLimit) : [await downloadDir()]
  return desktopDirectories.value
}

export async function selectDesktopDirectory(path: string) {
  const dirs = addRecentDirectory(await readDesktopDirectories(), path)
  const result = await nativeGraphql({ query: 'mutation($key:String!,$value:JSON!){setPref(key:$key,value:$value)}', variables: { key, value: dirs } }, 30000)
  if (result.errors?.length) throw GqlError.fromGraphql(result.errors[0])
  if (!result.data.setPref) throw new Error('Unable to save download directories')
  desktopDirectories.value = dirs
}

export async function pickDesktopDirectory() {
  const path = await open({ directory: true, defaultPath: desktopDirectories.value[0] })
  if (typeof path !== 'string') return false
  await selectDesktopDirectory(path)
  return true
}
