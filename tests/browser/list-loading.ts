import { ref } from 'vue'

function loadingList() {
  return {
    items: [], loading: true, listLoading: true, route: { params: { id: 'entry' } },
    selectedIds: [], total: 0, limit: 20, allCheckedAlertVisible: false, realAllChecked: false,
    selectRealAll() {}, clearSelection() {},
  }
}

function noActions() {
  return {}
}

export { loadingList as useContactsData, loadingList as useCallsData, loadingList as useFeedEntriesData, loadingList as useNotesData }
export { noActions as useContactsActions, noActions as useCallsActions, noActions as useFeedEntriesActions, noActions as useNotesActions }
export const useAppsData = () => ({ ...loadingList(), sortItems: [], sorting: false, appSortBy: 'name' })
export const useAppsActions = () => ({ fileInput: ref(null) })
export const appListTitle = (item: { name: string }) => item.name
