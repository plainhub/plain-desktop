import { expect, it, vi } from 'vitest'
import { h, nextTick, ref } from 'vue'
import VCheckbox from '@/components/base/VCheckbox.vue'
import { PackageType } from '@/lib/status'
import AppListItem from '@/views/apps/AppListItem.vue'
import { click, clientTemplate, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/views/apps/AppActionButtons.vue', () => ({ default: () => null }))
clientTemplate(AppListItem, 'src/views/apps/AppListItem.vue')
clientTemplate(VCheckbox, 'src/components/base/VCheckbox.vue')

it('keeps the same checkbox when previewing and cancelling a Shift selection', async () => {
  const date = '1970-01-01T00:00:00Z'
  const item = { id: 'app', name: 'Example', type: PackageType.USER, version: '1', path: '', icon: '', size: 1, installedAt: date, updatedAt: date, isUninstalling: false }
  const preview = ref<string[]>([])
  const toggleSelect = vi.fn()
  const view = renderView(() => h(AppListItem, {
    item, index: 0, isPhone: false, selectedIds: [], shiftEffectingIds: preview.value, shouldSelect: true,
    handleItemClick: vi.fn(), handleMouseOver: vi.fn(), toggleSelect,
  }), {}, { VCheckbox, FieldId: () => null, ListItemPhone: () => null })
  try {
    const checkbox = () => nodes(view.root).find(node => node.tag === 'input')!
    const input = checkbox()
    expect(input.props.checked).toBe(false)
    for (const ids of [[item.id], []]) {
      preview.value = ids
      await nextTick()
      expect(checkbox()).toBe(input)
      expect(input.props.checked).toBe(ids.length > 0)
    }
    click(input)
    expect(toggleSelect).toHaveBeenCalledExactlyOnceWith(expect.anything(), item, 0)
  } finally {
    view.unmount()
  }
})
