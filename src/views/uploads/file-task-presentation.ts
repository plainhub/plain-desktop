import { getDirFromPath, getFileName } from '@/lib/file-path'

const TRASH_FILE = /^[fd]_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})_(.+)$/i

export const FILE_TASK_ACTIONS = {
  COPY: 'copy',
  MOVE: 'move_to_folder',
  TRASH: 'move_to_trash',
  DELETE: 'delete',
  RESTORE: 'restore',
  CREATE_ZIP: 'file_task_create_zip',
  EXTRACT_ZIP: 'file_task_extract_zip',
} as const

export function isFinishedFileTask(status: string) {
  return status === 'DONE' || status === 'ERROR'
}

export function fileTaskDisplayName(path: string) {
  const name = getFileName(path)
  return name.match(TRASH_FILE)?.[2] || name || path
}

export function fileTaskLocation(path: string) {
  const parts = path.split(/[/\\]/)
  if (parts.includes('.plain-trash')) return ''
  return getFileName(getDirFromPath(path))
}

export function fileTaskSummary(paths: string[]) {
  const names = paths.map(fileTaskDisplayName)
  return {
    title: names[0] ?? '',
    location: paths.length === 1 ? fileTaskLocation(paths[0]) : '',
    more: names.slice(1, 4),
    hiddenCount: Math.max(0, names.length - 4),
  }
}
