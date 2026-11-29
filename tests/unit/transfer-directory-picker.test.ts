import { afterEach, expect, it, vi } from 'vitest'
import { h } from 'vue'
import TransferDropdown from '@/components/TransferDropdown.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import { click, clientTemplate, content, flush, nodes, renderView } from '../helpers/vue-node-renderer'

clientTemplate(TransferDropdown, 'src/components/TransferDropdown.vue')
clientTemplate(VDropdown, 'src/components/base/VDropdown.vue')
afterEach(() => vi.unstubAllGlobals())

it.each([true, false])('hides the transfer menu while picking, then restores the correct page (chosen=%s)', async chosen => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  const destination = '/fixtures/archive/photos'
  const picker = Promise.withResolvers<boolean>()
  const { root, portal, unmount } = renderView(TransferDropdown, {
    mode: 'upload', destination, folders: [destination], editable: true, chooseDirectory: () => picker.promise,
  }, { VDropdown, VIconButton: { render: () => h('button') } }, element => Object.assign(element, {
    focus() {}, getBoundingClientRect: () => ({ left: 0, top: 0, bottom: 40, right: 40, width: 40 }),
  }))
  const button = (label: string) => nodes(portal).find(n => n.tag === 'button' && content(n).includes(label))
  try {
    click(nodes(root).find(n => n.tag === 'button')!.parent!)
    await flush()
    expect(content(button('save_to')!)).toContain(destination)
    click(button('save_to')!)
    await flush()
    expect(button(destination)).toBeDefined()
    click(button('choose_another_folder')!)
    await flush()
    expect(nodes(portal).some(n => n.props.class?.includes('transfer-menu'))).toBe(false)
    picker.resolve(chosen)
    await flush()
    expect(button(chosen ? 'upload_files' : 'choose_another_folder')).toBeDefined()
  } finally { unmount() }
})
