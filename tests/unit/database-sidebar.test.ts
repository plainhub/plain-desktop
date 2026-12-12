import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import DeveloperDatabaseSidebar from '@/views/developer/DeveloperDatabaseSidebar.vue'
import RawDataPopup from '@/components/RawDataPopup.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

vi.mock('@/stores/temp', () => ({ useTempStore: () => ({ app: { developerMode: true } }) }))
clientTemplate(DeveloperDatabaseSidebar, 'src/views/developer/DeveloperDatabaseSidebar.vue')
clientTemplate(RawDataPopup, 'src/components/RawDataPopup.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
afterEach(() => vi.unstubAllGlobals())

function sidebar() {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  vi.stubGlobal('document', new EventTarget())
  return renderView(DeveloperDatabaseSidebar, {
    tables: [{ name: 'notes', createSql: 'CREATE TABLE notes (id TEXT)', columns: [] }, { name: 'feeds', createSql: sql, columns: [] }],
    activeTable: 'notes', loading: false,
  }, {
    VCircularProgress: { render: () => null },
    NoDataPlaceholder: { render: () => null },
    Sidebar2: { setup: (_, { slots }) => () => h('aside', slots.default?.()) },
    VIconButton: { render: () => h('button') },
  }, element => Object.assign(element, { getBoundingClientRect: () => ({ width: 40, bottom: 40, right: 40 }) }))
}

const sql = `CREATE TABLE audio_queue_items (
    file_id TEXT NOT NULL PRIMARY KEY CHECK(length(file_id)>0),
    sort_order INTEGER NOT NULL CHECK(sort_order>=0)
)`

it.each(['notes', 'feeds'])('opens only the original SQL of the requested table %s', async table => {
  const view = sidebar()
  try {
    const elements = nodes(view.root)
    expect(elements.find(n => n.props.class?.includes('selected'))?.children[0].text).toBe('notes')
    const names = elements.filter(n => n.props.class === 'table-name')
    expect(names.map(n => [n.text, n.props['aria-pressed']])).toEqual([['notes', true], ['feeds', false]])
    const help = elements.find(n => n.props['aria-label'] === `${table}: CREATE TABLE`)!
    click(help.parent!)
    await flush()
    expect(content(view.portal)).toBe(table === 'notes' ? 'CREATE TABLE notes (id TEXT)' : sql)
  } finally { view.unmount() }
})
