import { invoke } from '@/lib/api/native-invoke'

export async function resolveLocalFilePath(reference: string): Promise<string> {
  const paths = await invoke<Array<string | null>>('native_file_paths', { paths: [reference] })
  const path = Array.isArray(paths) ? paths[0] : null
  if (typeof path !== 'string' || !path) throw new Error('File reference could not be resolved')
  return path
}

export async function revealLocalFile(reference: string): Promise<void> {
  await invoke('reveal_file', { path: await resolveLocalFilePath(reference) })
}

export async function saveLocalFileAs(reference: string, name: string): Promise<void> {
  await invoke('save_file_as', { path: await resolveLocalFilePath(reference), name })
}

export async function copyLocalFile(reference: string): Promise<void> {
  await invoke('copy_file_to_clipboard', { path: await resolveLocalFilePath(reference) })
}
