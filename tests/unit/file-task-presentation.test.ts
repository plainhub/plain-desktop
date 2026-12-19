import RawDataPopup from '@/components/RawDataPopup.vue'
import { afterEach, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { fileTaskDisplayName, fileTaskLocation, fileTaskSummary } from '@/views/uploads/file-task-presentation'
import FileTaskRow from '@/views/uploads/FileTaskRow.vue'
import VListItem from '@/components/base/VListItem.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import TaskCard from '@/components/TaskCard.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const app = reactive({ developerMode: true, debug: true })
vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app }) }))
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, count?: number) => count == null ? key : `${key}:${count}` }) }))
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(TaskCard, 'src/components/TaskCard.vue')
clientTemplate(FileTaskRow, 'src/views/uploads/FileTaskRow.vue')
clientTemplate(VListItem, 'src/components/base/VListItem.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
clientTemplate(VCircularProgress, 'src/components/base/VCircularProgress.vue')
afterEach(() => vi.unstubAllGlobals())

const volumes = [{ mountPoint: '/storage/emulated/0' }, { mountPoint: '/data' }]

function mountRow(task: Record<string, unknown>, removeTask = vi.fn().mockResolvedValue(undefined)) {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  return renderView(FileTaskRow, { task, removeTask, volumes }, { VCircularProgress }, element => {
    Object.assign(element, { getBoundingClientRect: () => ({ width: 100, top: 16, right: 100, bottom: 48 }), scrollHeight: 32, offsetHeight: 32, clientHeight: 32 })
  })
}

it('uses the restored file name instead of the trash storage name', () => {
  const path = '/data/.plain-trash/data/2026/12/f_019b1f40-5600-7000-8000-000000000001_vacation.jpg'
  expect(fileTaskDisplayName(path)).toBe('vacation.jpg')
  expect(fileTaskLocation(path, volumes)).toBe('')
})

it('keeps an ordinary file name and its parent folder', () => {
  expect(fileTaskDisplayName('/Pictures/vacation.jpg')).toBe('vacation.jpg')
  expect(fileTaskLocation('/Pictures/vacation.jpg', volumes)).toBe('Pictures')
  expect(fileTaskSummary(['/Pictures/vacation.jpg'], volumes)).toEqual({
    title: 'vacation.jpg',
    location: 'Pictures',
  })
})

it('identifies roots by the volume mount point, not by the directory name', () => {
  expect(fileTaskLocation('/storage/emulated/0/example.mp4', volumes)).toBe('')
  expect(fileTaskLocation('/data/example.mp4', volumes)).toBe('')
  expect(fileTaskLocation('/storage/emulated/0/Download/example.mp4', volumes)).toBe('Download')
  expect(fileTaskLocation('/storage/emulated/0/Download/0/example.mp4', volumes)).toBe('0')
  expect(fileTaskLocation('/storage/emulated/0/example.mp4', [])).toBe('')
})

it.each(['QUEUED', 'RUNNING'])('identifies a %s restore before any path completes', status => {
  const sourcePaths = ['/data/.plain-trash/data/2026/12/d_019b1f40-5600-7000-8000-000000000001_project']
  const view = mountRow({ id: 'task', type: 'RESTORE', status, error: '', sourcePaths, completedPaths: [] })
  try {
    expect(nodes(view.root).find(node => node.props.class === 'title')?.props.title).toBe('project')
    expect(content(view.root)).toContain('restore')
  } finally { view.unmount() }
})

it('shows the restored file name and uses × instead of a completed badge', async () => {
  const removeTask = vi.fn().mockResolvedValue(undefined)
  const view = mountRow({
    id: 'fixture-task',
    type: 'RESTORE',
    status: 'DONE',
    error: '',
    completedPaths: ['/data/.plain-trash/data/2026/12/f_019b1f40-5600-7000-8000-000000000001_vacation.jpg'],
  }, removeTask)
  try {
    const text = content(view.root)
    expect(text).toContain('vacation.jpg')
    expect(text).toContain('restore')
    expect(text).not.toContain('completed')
    const remove = nodes(view.root).find(node => node.tag === 'button' && node.props['aria-label'] === 'remove')!
    click(remove)
    await flush()
    expect(removeTask).toHaveBeenCalledExactlyOnceWith('fixture-task')
    expect(text).not.toContain('f_019b1f40')
  } finally {
    view.unmount()
  }
})

it('keeps the full file name in the shared plain title for visual ellipsis and hover', () => {
  const name = 'long-file-name-that-needs-to-fit-next-to-the-task-remove-button.mp4'
  const view = mountRow({ id: 'task', type: 'RESTORE', status: 'DONE', error: '', completedPaths: [`/Movies/${name}`] })
  try {
    const title = nodes(view.root).find(node => node.props.title === name)
    expect(title?.props.class).toBe('title')
    expect(content(title!)).toBe(name)
  } finally {
    view.unmount()
  }
})

it('joins every completed file name with comma-space in one title', () => {
  const completedPaths = ['/a/root.xml', '/a/ui.xml', '/a/boot.img', '/a/notes.txt', '/a/final.txt']
  const view = mountRow({ id: 'task', type: 'TRASH', status: 'DONE', error: '', completedPaths })
  try {
    const title = nodes(view.root).find(node => node.props.class === 'title')
    expect(content(title!)).toBe('root.xml, ui.xml, boot.img, notes.txt, final.txt')
    expect(title?.props.title).toBe(content(title!))
    const subtitle = nodes(view.root).find(node => node.props.class === 'subtitle')
    expect(content(subtitle!)).toBe('move_to_trash · x_items:5')
    expect(nodes(subtitle!).some(node => node.tag === 'br')).toBe(false)
  } finally {
    view.unmount()
  }
})

it('omits the Android storage root and opens task JSON from the subtitle', async () => {
  const task = { id: 'fixture-task', type: 'TRASH', status: 'DONE', error: '', completedPaths: ['/storage/emulated/0/example.mp4'] }
  const view = mountRow(task)
  try {
    const rawNode = () => nodes(view.portal).find(node => node.tag === 'pre' && node.props.class === 'view-raw')
    expect(rawNode()).toBeUndefined()
    const row = nodes(view.root).find(node => node.tag === 'article')!
    expect(row.props.class).toBe('transfer-task file-task')
    const subtitle = nodes(row).find(node => node.props.class === 'subtitle')
    expect(subtitle).toBeDefined()
    expect(content(subtitle!)).toBe('move_to_trash')
    expect(nodes(subtitle!).some(node => node.tag === 'button')).toBe(false)
    const trigger = nodes(subtitle!).find(node => node.props['aria-haspopup'] === 'dialog')!
    expect(trigger.props.style).toBeUndefined()
    click(trigger.parent!)
    await flush()
    expect(JSON.parse(content(rawNode()!))).toEqual(task)
    fire(rawNode()!, 'onKeydown', { key: 'Escape', stopPropagation() {} })
    await flush()
    expect(rawNode()).toBeUndefined()
  } finally {
    view.unmount()
  }
})

it.each([['QUEUED', 'pending', 'delete'], ['RUNNING', 'processing', 'delete'], ['ERROR', 'FAILED', 'remove']])('keeps the %s status and deletes the selected task', async (status, label, action) => {
  const remove = vi.fn().mockResolvedValue(undefined)
  const view = mountRow({ id: 'task', type: 'MOVE', status, error: status === 'ERROR' ? 'fixture failure' : '', sourcePaths: ['/data/Docs/note.txt'], completedPaths: [] }, remove)
  try {
    expect(content(view.root)).toContain(label)
    if (status === 'RUNNING') expect(content(view.root)).toContain('move_to_folder · Docs')
    expect(content(view.root)).not.toContain('session_management.view_raw')
    const button = nodes(view.root).find(node => node.tag === 'button' && node.props['aria-label'] === action)
    expect(button).toBeDefined()
    click(button!)
    await flush()
    expect(remove).toHaveBeenCalledExactlyOnceWith('task')
  } finally {
    view.unmount()
  }
})

it('removes raw task controls and closes the popup when developer mode turns off even in debug builds', async () => {
  const view = mountRow({ id: 'private-task', type: 'TRASH', status: 'DONE', error: '', completedPaths: ['/example.mp4'] })
  const trigger = () => nodes(view.root).find(node => node.props['aria-haspopup'] === 'dialog')
  const popup = () => nodes(view.portal).find(node => node.tag === 'pre')
  try {
    const target = trigger()!
    Object.assign(target, { click: () => click(target.parent!) })
    fire(target, 'onKeydown', { key: 'Enter', preventDefault() {}, stopPropagation() {} })
    await flush()
    expect(content(popup()!)).toContain('private-task')
    app.developerMode = false
    await flush()
    expect(popup()).toBeUndefined()
    expect(trigger()).toBeUndefined()
    expect(content(view.root)).toContain('move_to_trash')
    app.developerMode = true
    await flush()
    expect(trigger()).toBeDefined()
    expect(popup()).toBeUndefined()
  } finally { view.unmount(); app.developerMode = true }
})
