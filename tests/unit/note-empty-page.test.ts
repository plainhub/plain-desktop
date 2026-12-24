import { expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import EmptyDetailCard from '@/components/EmptyDetailCard.vue'
import NoteCreateButton from '@/views/notes/NoteCreateButton.vue'
import NoteEmptyView from '@/views/notes/NoteEmptyView.vue'
import VFilledButton from '@/components/base/VFilledButton.vue'
import { encodeBase64 } from '@/lib/strutil'
import { click, clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

const push = vi.fn()
const query = ref({ q: '' })
vi.mock('vue-router', () => ({ useRoute: () => ({ get query() { return query.value } }), useRouter: () => ({ push }) }))

it('offers the existing create route in the empty panel and keeps creation out of trash', async () => {
  const component = clientTemplate(NoteEmptyView, 'src/views/notes/NoteEmptyView.vue')
  clientTemplate(EmptyDetailCard, 'src/components/EmptyDetailCard.vue')
  clientTemplate(NoteCreateButton, 'src/views/notes/NoteCreateButton.vue')
  clientTemplate(VFilledButton, 'src/components/base/VFilledButton.vue')
  const view = renderView(component, {}, { VFilledButton, VCircularProgress: { render: () => null } })
  try {
    expect(content(view.root)).toContain('no_note_selected')
    expect(content(view.root)).toContain('select_or_create_note')
    const button = () => nodes(view.root).find(node => node.tag === 'button')
    expect(content(button()!)).toBe('new_note')
    click(button()!)
    expect(push).toHaveBeenCalledExactlyOnceWith('/notes/create')
    query.value = { q: encodeBase64('trash:true') }
    await nextTick()
    expect(button()).toBeUndefined()
    expect(content(view.root)).not.toContain('select_or_create_note')
  } finally { view.unmount() }
})
