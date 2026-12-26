import { compile } from 'sass'
import { getEventListeners } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'
import { h, ref, toRaw } from 'vue'
import ContactPickerDropdown from '@/components/ContactPickerDropdown.vue'
import EmojiTextField from '@/components/EmojiTextField.vue'
import VTextField from '@/components/base/VTextField.vue'
import VDropdown from '@/components/base/VDropdown.vue'
import VDropdownMenu from '@/components/base/VDropdownMenu.vue'
import { click, clientTemplate, content, fire, flush, nodes, renderView } from '../helpers/vue-node-renderer'

const Dropdown = clientTemplate({ ...VDropdown }, 'src/components/base/VDropdown.vue')

afterEach(() => vi.unstubAllGlobals())

it('follows the caret while typing an emoji shortcode in a wide text field', async () => {
  const marker = { style: {}, offsetLeft: 48, offsetTop: 12 }
  const mirror = { style: {}, append() {}, remove() {} }
  vi.stubGlobal('document', Object.assign(new EventTarget(), {
    body: { append() {} },
    createElement: (tag: string) => tag === 'div' ? mirror : marker,
  }))
  vi.stubGlobal('getComputedStyle', () => ({ lineHeight: '24px' }))
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  const view = renderView(clientTemplate(EmojiTextField, 'src/components/EmojiTextField.vue'), { type: 'textarea' }, {
    VDropdown: Dropdown,
    VTextField: clientTemplate(VTextField, 'src/components/base/VTextField.vue'),
  }, element => Object.assign(element, {
    clientLeft: 0, clientTop: 0, scrollLeft: 0, scrollTop: 0, clientWidth: 680,
    getBoundingClientRect: () => element.props.class?.includes('v-dropdown-portal')
      ? { width: 320 } : { left: 40, right: 720, top: 540, bottom: 540, width: 680 },
    scrollHeight: 264, offsetHeight: 264, clientHeight: 264,
  }))
  try {
    const input = nodes(view.root).find(node => node.tag === 'textarea')!
    fire(input, 'onInput', { target: Object.assign(input, { value: '❤️ :', selectionStart: 4 }) })
    await flush()
    expect(content(view.portal)).toContain(':thumbsup:')
    const menu = () => nodes(view.portal).find(node => node.tag === 'div')?.props.style
    expect(menu()).toMatchObject({ left: '88px', bottom: '56px' })
    marker.offsetLeft = 64
    fire(input, 'onInput', { target: Object.assign(input, { value: '❤️ :he', selectionStart: 6 }) })
    await flush()
    expect(menu()).toMatchObject({ left: '104px', bottom: '56px' })
    marker.offsetLeft = 640
    marker.offsetTop = 60
    fire(input, 'onClick', { target: Object.assign(input, { selectionStart: 4, scrollTop: 24 }) })
    await flush()
    expect(menu()).toMatchObject({ left: '464px', bottom: '32px' })
  } finally {
    view.unmount()
  }
})

it.each([
  { name: 'prefers below despite room beside and more room above', left: 400, top: 370, expected: { left: '232px', top: '410px' } },
  { name: 'aligns the menu with the trigger left edge', alignLeft: true, left: 400, top: 100, expected: { left: '400px', top: '140px' } },
  { name: 'keeps a left-aligned menu inside the viewport', alignLeft: true, left: 700, top: 100, expected: { left: '584px', top: '140px' } },
  { name: 'flips above near the bottom', left: 400, top: 540, expected: { left: '232px', bottom: '68px', maxHeight: '400px' } },
  { name: 'clamps at the left edge', left: 24, top: 100, expected: { left: '16px', top: '140px' } },
  { name: 'clamps at the right edge', left: 760, top: 100, expected: { left: '584px', top: '140px' } },
])('$name', async ({ alignLeft, left, top, expected }) => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  const open = ref(false)
  const { root, portal, unmount } = renderView({
    render: () => h(Dropdown, { alignLeft, modelValue: open.value, 'onUpdate:modelValue': (value: boolean) => { open.value = value } }, {
      trigger: () => h('button', 'Actions'),
      default: () => h('button', 'Add to Bookmarks'),
    }),
  }, {}, {}, element => {
    Object.assign(element, { getBoundingClientRect: () => ({ width: 200, height: 100 }), scrollHeight: 100, offsetHeight: 100, clientHeight: 100 })
  })
  try {
    const trigger = nodes(root).find(element => element.tag === 'button')!.parent!
    Object.assign(trigger, { getBoundingClientRect: () => ({ left, right: left + 32, top, bottom: top + 32 }) })
    click(trigger)
    await flush()
    expect(nodes(portal).find(element => element.tag === 'div')?.props.style).toMatchObject(expected)
  } finally {
    unmount()
  }
})

it('applies the raised dark menu background to the open dropdown portal', async () => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  const view = renderView(Dropdown, { modelValue: true }, {}, element => Object.assign(element, {
    getBoundingClientRect: () => ({ left: 16, right: 48, top: 16, bottom: 48, width: 32 }),
  }))
  try {
    await flush()
    const menu = nodes(view.portal).find(node => node.tag === 'div')!
    const css = compile('src/styles/_base.scss').css
    expect(menu.props.class.split(' ')).toContain('dropdown-menu')
    expect(css).toMatch(/\.dark \.dropdown-menu[^{]*\{\s*background-color: var\(--md-sys-color-surface-container-highest\)/)
  } finally { view.unmount() }
})

it.each([false, true])('listens only while a menu is open (initially open: %s)', async initiallyOpen => {
  const doc = new EventTarget()
  const viewport = Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', viewport)
  const listeners = () => [
    getEventListeners(doc, 'click').length, getEventListeners(doc, 'animationend').length, getEventListeners(doc, 'dropdown-toggle').length,
    getEventListeners(viewport, 'resize').length, getEventListeners(viewport, 'scroll').length,
  ]
  const states = [ref(initiallyOpen), ref(false)]
  const opened = vi.fn()
  let top = 16
  const view = renderView({
    render: () => h('main', states.map((state, index) => h(Dropdown, {
      modelValue: state.value,
      'onUpdate:modelValue': (value: boolean) => { state.value = value },
      onOpened: () => opened(index),
    }, { trigger: () => h('button'), default: () => h('span', String(index)) }))),
  }, {}, {}, element => Object.assign(element, {
    getBoundingClientRect: () => ({ left: 80, right: 120, top, bottom: top + 32, width: 40 }),
    scrollHeight: 100, offsetHeight: 100, clientHeight: 100,
    contains: (target: unknown) => nodes(element).some(node => node === target),
  }))
  const triggers = nodes(view.root).filter(node => node.tag === 'button').map(node => node.parent!)
  const menu = () => nodes(view.portal).find(node => node.tag === 'div')
  try {
    await flush()
    if (!initiallyOpen) {
      expect(listeners()).toEqual([0, 0, 0, 0, 0])
      click(triggers[0]!)
      await flush()
    }
    expect(listeners()).toEqual([1, 1, 1, 1, 1])
    expect(opened).toHaveBeenCalledExactlyOnceWith(0)
    expect(menu()?.props.style).toMatchObject({ top: '56px', visibility: 'visible' })
    top = 100
    viewport.dispatchEvent(new Event('scroll'))
    await flush()
    expect(menu()?.props.style.top).toBe('140px')
    top = 200
    viewport.dispatchEvent(new Event('resize'))
    await flush()
    expect(menu()?.props.style.top).toBe('240px')

    top = 240
    Object.assign(doc, { contains: (target: unknown) => toRaw(target) === triggers[0] })
    doc.dispatchEvent(new Event('animationend'))
    await flush()
    expect(menu()?.props.style.top).toBe('280px')

    click(triggers[1]!)
    await flush()
    expect(states.map(state => state.value)).toEqual([false, true])
    expect(content(menu()!)).toBe('1')
    expect(listeners()).toEqual([1, 1, 1, 1, 1])
    doc.dispatchEvent(new Event('click'))
    await flush()
    expect(menu()).toBeUndefined()
    expect(listeners()).toEqual([0, 0, 0, 0, 0])
    click(triggers[0]!)
    await flush()
    expect(listeners()).toEqual([1, 1, 1, 1, 1])
  } finally { view.unmount() }
  expect(listeners()).toEqual([0, 0, 0, 0, 0])
})

it('opens the aligned contact menu only after loading with matches', async () => {
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  const picker = clientTemplate({ ...ContactPickerDropdown }, 'src/components/ContactPickerDropdown.vue')
  const loading = ref(true)
  const contacts = ref([{ id: '1', firstName: 'Example', phoneNumbers: [{ value: '333' }] }])
  const view = renderView({ render: () => h(picker, {
    modelValue: true, contacts: contacts.value, loading: loading.value, selectedName: '',
  }) }, {}, {
    VDropdown: Dropdown, VIconButton: {},
  }, element => Object.assign(element, {
    getBoundingClientRect: () => element.props.class === 'v-dropdown-trigger' ? { left: 80, right: 536, width: 456, top: 100, bottom: 156 } : { width: 64 },
    scrollHeight: 64, offsetHeight: 64, clientHeight: 64,
  }))
  try {
    await flush()
    const menu = () => nodes(view.portal).find(node => node.tag === 'div')
    expect(menu()).toBeUndefined()
    loading.value = false
    await flush()
    expect(menu()?.props.style).toMatchObject({ left: '80px', width: '456px', top: '164px' })
    contacts.value = []
    await flush()
    expect(menu()).toBeUndefined()
  } finally { view.unmount() }
})

it('keeps a side menu next to its external anchor and flips it on resize', async () => {
  const viewport = Object.assign(new EventTarget(), { innerWidth: 960, innerHeight: 600 })
  const anchor = { getBoundingClientRect: () => ({ left: 280, right: 520, top: 480, bottom: 520 }) }
  vi.stubGlobal('window', viewport)
  vi.stubGlobal('document', Object.assign(new EventTarget(), { getElementById: (id: string) => id === 'languages' ? anchor : null }))
  const view = renderView(VDropdownMenu, { modelValue: true, anchor: 'languages', side: true }, {}, element => {
    Object.assign(element, { getBoundingClientRect: () => ({ width: 240 }), offsetHeight: 320 })
  })
  try {
    await flush()
    const menu = nodes(view.root).find(node => node.tag === 'div')!
    expect(menu.props.style).toMatchObject({ left: '524px', top: '200px' })
    viewport.innerWidth = 640
    viewport.dispatchEvent(new Event('resize'))
    await flush()
    expect(menu.props.style).toMatchObject({ left: '36px', top: '200px' })
  } finally { view.unmount() }
})

it('opens dropdown actions from the keyboard and returns focus on Escape', async () => {
  const open = ref(false)
  class Element {}
  vi.stubGlobal('HTMLElement', Element)
  const doc = Object.assign(new EventTarget(), { activeElement: null as unknown, body: {} })
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 800, innerHeight: 600 }))
  const view = renderView({
    render: () => h(Dropdown, { modelValue: open.value, 'onUpdate:modelValue': (value: boolean) => { open.value = value } }, {
      trigger: () => h('button', 'Sort'),
      default: () => h('button', { class: 'dropdown-item' }, 'Name'),
    }),
  }, {}, {}, element => {
    Object.assign(element, {
      tagName: element.tag.toUpperCase(),
      focus() { doc.activeElement = element },
      contains: (target: unknown) => nodes(element).some(node => node === target),
      querySelector: () => nodes(element).find(node => node.tag === 'button'),
      getBoundingClientRect: () => ({ width: 200, left: 20, right: 220, top: 80, bottom: 112 }),
      scrollHeight: 60, offsetHeight: 60, clientHeight: 60,
    })
  })
  try {
    const trigger = nodes(view.root).find(node => node.tag === 'button')!
    Object.setPrototypeOf(trigger, Element.prototype)
    doc.activeElement = trigger
    click(trigger.parent!)
    await flush()
    const action = nodes(view.portal).find(node => node.props.class === 'dropdown-item')!
    expect(doc.activeElement === action).toBe(true)
    doc.activeElement = doc.body
    fire(action.parent!, 'onKeydown', { key: 'Escape', stopPropagation() {}, preventDefault() {} })
    await flush()
    expect(open.value).toBe(false)
    expect(doc.activeElement === trigger).toBe(true)
  } finally { view.unmount() }
})
