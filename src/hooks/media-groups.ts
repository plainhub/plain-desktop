import { computed, type Ref } from 'vue'
import type { useSelectable } from '@/hooks/list'
import { getGroupDateKey, formatGroupDateLabel } from '@/lib/file'
import { sortByName } from '@/lib/array'

interface GroupEntry<T> {
  item: T
  idx: number
}

export function useMediaGroups<T extends { id: string; takenAt?: string; createdAt: string }>(items: Ref<T[]>, selection: ReturnType<typeof useSelectable>) {
  const groupedItems = computed(() => {
    const groups = new Map<string, GroupEntry<T>[]>()
    items.value.forEach((item, idx) => {
      const key = getGroupDateKey(item.takenAt, item.createdAt)
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key)!.push({ item, idx })
    })
    return sortByName(Array.from(groups.entries()), e => e[0]).reverse().map(([date, entries]) => ({
      date, dateLabel: formatGroupDateLabel(date), entries,
    }))
  })
  const firstGroupedIndex = computed(() => groupedItems.value[0]?.entries[0]?.idx)
  type Group = typeof groupedItems.value[number]
  const rows = (group: Group) => group.entries.map(entry => entry.item)
  const groupCheckboxState = (group: Group) => selection.groupSelectionState(rows(group))
  const toggleGroup = (event: Event, group: Group) => selection.toggleGroupChecked(event, rows(group))
  function toggleGroupByText(group: Group) {
    const items = rows(group)
    selection.setGroupChecked(items, !selection.groupSelectionState(items).checked)
  }
  return { groupedItems, firstGroupedIndex, groupCheckboxState, toggleGroup, toggleGroupByText }
}
