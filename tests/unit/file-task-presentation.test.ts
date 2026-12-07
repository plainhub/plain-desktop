import { afterEach, expect, it, vi } from 'vitest'
import { fileTaskDisplayName, fileTaskLocation, fileTaskSummary } from '@/views/uploads/file-task-presentation'
import FileTaskRow from '@/views/uploads/FileTaskRow.vue'
import VListItem from '@/components/base/VListItem.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import VCircularProgress from '@/components/base/VCircularProgress.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string, count?: number) => count == null ? key : `${key}:${count}` }) }))
clientTemplate(FileTaskRow, 'src/views/uploads/FileTaskRow.vue')
clientTemplate(VListItem, 'src/components/base/VListItem.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
afterEach(() => vi.unstubAllGlobals())

function mountRow(task: Record<string, unknown>) {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  return renderView(FileTaskRow, { task }, { VCircularProgress }, element => {
    Object.assign(element, { getBoundingClientRect: () => ({ width: 100, top: 16, right: 100, bottom: 48 }), scrollHeight: 32, offsetHeight: 32, clientHeight: 32 })
  })
}

it('uses the restored file name instead of the trash storage name', () => {
  const path = '/data/.plain-trash/data/2026/12/f_019b1f40-5600-7000-8000-000000000001_vacation.jpg'
  expect(fileTaskDisplayName(path)).toBe('vacation.jpg')
  expect(fileTaskLocation(path)).toBe('')
})

it('keeps an ordinary file name and its parent folder', () => {
  expect(fileTaskDisplayName('/Pictures/vacation.jpg')).toBe('vacation.jpg')
  expect(fileTaskLocation('/Pictures/vacation.jpg')).toBe('Pictures')
  expect(fileTaskSummary(['/Pictures/vacation.jpg'])).toEqual({
    title: 'vacation.jpg',
    location: 'Pictures',
    more: [],
    hiddenCount: 0,
  })
})

it('shows the restored file name, the action, and the status', () => {
  const view = mountRow({
    id: 'fixture-task',
    type: 'RESTORE',
    status: 'DONE',
    error: '',
    completedPaths: ['/data/.plain-trash/data/2026/12/f_019b1f40-5600-7000-8000-000000000001_vacation.jpg'],
  })
  try {
    const text = content(view.root)
    expect(text).toContain('vacation.jpg')
    expect(text).toContain('restore')
    expect(text).toContain('completed')
    expect(text).not.toContain('f_019b1f40')
  } finally {
    view.unmount()
  }
})

it('lists a few additional names and counts the rest', () => {
  const paths = ['/a/one.txt', '/a/two.txt', '/a/three.txt', '/a/four.txt', '/a/five.txt', '/a/six.txt']
  expect(fileTaskSummary(paths)).toEqual({
    title: 'one.txt',
    location: '',
    more: ['two.txt', 'three.txt', 'four.txt'],
    hiddenCount: 2,
  })
})

it('opens and closes the complete task JSON using the leading icon', async () => {
  const task = { id: 'fixture-task', type: 'RESTORE', status: 'DONE', error: '', completedPaths: ['/Movies/example.mp4'] }
  const view = mountRow(task)
  try {
    const rawNode = () => nodes(view.portal).find(node => node.tag === 'pre' && node.props.class === 'view-raw')
    expect(rawNode()).toBeUndefined()
    const trigger = nodes(view.root).find(node => node.tag === 'button' && node.props['aria-label'] === 'session_management.view_raw')
    expect(trigger).toBeDefined()
    click(trigger!.parent!)
    await flush()
    expect(JSON.parse(content(rawNode()!))).toEqual(task)
    fire(rawNode()!, 'onKeydown', { key: 'Escape', stopPropagation() {} })
    await flush()
    expect(rawNode()).toBeUndefined()
  } finally {
    view.unmount()
  }
})
