import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import { NodeTypes, type ElementNode, type TemplateChildNode } from '@vue/compiler-dom'
import { h, nextTick, ref } from 'vue'
import { expect, it } from 'vitest'
import CheckIcon from '~icons/lucide/check'
import MediaThumbnail from '@/components/media/MediaThumbnail.vue'
import VCheckbox from '@/components/base/VCheckbox.vue'
import VIconButton from '@/components/base/VIconButton.vue'
import { clientTemplate, content, nodes, renderView } from '../helpers/vue-node-renderer'

function vueFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory()
    ? vueFiles(join(directory, entry.name))
    : entry.name.endsWith('.vue') ? [join(directory, entry.name)] : [])
}

function attribute(node: ElementNode, name: string) {
  const prop = node.props.find(p => p.type === NodeTypes.ATTRIBUTE && p.name === name
    || p.type === NodeTypes.DIRECTIVE && p.name === 'bind' && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.content === name)
  return prop?.type === NodeTypes.ATTRIBUTE ? prop.value?.content : prop?.exp?.type === NodeTypes.SIMPLE_EXPRESSION ? prop.exp.content : undefined
}

function hasName(node: ElementNode, name: string) {
  const value = attribute(node, name)?.trim()
  return !!value && !/^(?:null|undefined|false|(["'`])\s*\1)$/.test(value)
}

function text(node: TemplateChildNode): string {
  if (node.type === NodeTypes.TEXT) return node.content.trim()
  if (node.type === NodeTypes.INTERPOLATION) return '{{text}}'
  if (node.type !== NodeTypes.ELEMENT || node.tag === 'svg' || node.tag.startsWith('i-') || attribute(node, 'aria-hidden') === 'true') return ''
  return attribute(node, 'alt') || node.children.map(text).join(' ').trim()
}

const namedSlotWrappers = new Set([
  'src/components/base/VFilledButton.vue',
  'src/components/base/VOutlinedButton.vue', 'src/components/base/VTextButton.vue',
  'src/components/Sidebar2ListItem.vue', 'src/views/notes/NoteCreateButton.vue',
])

function isIconChild(node: TemplateChildNode): boolean {
  return node.type === NodeTypes.ELEMENT && (node.tag.startsWith('i-') || node.tag === 'svg'
    || node.children.some(isIconChild))
}

function missingNames(file: string, source: string) {
  const missing: string[] = []
  const { descriptor: { template }, errors } = parse(source, { filename: file })
  if (errors.length) throw new Error(file + ' ' + errors.join(' '))
  const visit = (node: TemplateChildNode, insideLabel = false) => {
    if (node.type !== NodeTypes.ELEMENT) return
    const tag = node.tag.replaceAll('-', '').toLowerCase()
    const target = tag === 'component' ? attribute(node, 'is') ?? '' : ''
    const dynamicButton = /\bbutton\b/i.test(target)
    const role = attribute(node, 'role')
    const iconButton = tag === 'viconbutton' || /\bv-?icon-?button\b/i.test(target)
    if (iconButton && !hasName(node, 'aria-label') && !hasName(node, 'ariaLabel')) {
      missing.push(`${file}:${node.loc.start.line} <${node.tag}> requires aria-label`)
    }
    const checkbox = tag === 'vcheckbox'
    const button = checkbox || dynamicButton && !iconButton || tag === 'button' || /^v(?:filled|outlined|text)button$/.test(tag)
      || role === 'button' || tag === 'a' && !!attribute(node, 'href') || tag === 'routerlink'
    const click = node.props.some(p => p.type === NodeTypes.DIRECTIVE && p.name === 'on'
      && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.content === 'click' && !!p.exp)
    if (click && attribute(node, 'class')?.split(' ').includes('dropdown-item') && tag === 'div' && role !== 'option') {
      missing.push(`${file}:${node.loc.start.line} non-button dropdown action`)
    }
    const graphic = click && !node.children.some(child => child.type === NodeTypes.ELEMENT && child.tag === 'input') && /^(?:div|span|i-|svg)/.test(node.tag) && (node.tag.startsWith('i-') || node.children.some(isIconChild)
      || /(?:context-menu-updown|color-dot)/.test(attribute(node, 'class') ?? ''))
    const explicit = checkbox ? hasName(node, 'label') || hasName(node, 'labelled-by') || hasName(node, 'labelledBy')
      : hasName(node, 'aria-label') || hasName(node, 'aria-labelledby')
    const visibleText = node.children.map(text).join(' ').trim()
    const meaningful = tag === 'vlistitem' && hasName(node, 'title')
      || !!visibleText && !/^(?:[BIU!✓×+←→‹›…])$/.test(visibleText)
    const slotWrapper = namedSlotWrappers.has(file) && node.loc.source.includes('<slot')
    if ((button || graphic && !meaningful) && !explicit && !slotWrapper && !(checkbox && insideLabel)
      && (checkbox || !meaningful)) {
      missing.push(`${file}:${node.loc.start.line} <${node.tag}>`)
    }
    node.children.forEach(child => visit(child, insideLabel || node.tag === 'label' && !!node.children.map(text).join(' ').trim()))
  }
  template?.ast?.children.forEach(child => visit(child))
  return missing
}

it.each([
  '<component :is="VIconButton" />',
  '<component is="button"><i-lucide-trash /></component>',
  '<v-checkbox label=" " />',
  '<VIconButton v-tooltip="action" />',
  '<v-icon-button title="Copy"><svg /></v-icon-button>',
  '<v-icon-button aria-label="  " />',
  `<v-icon-button :aria-label="''" />`,
  '<v-icon-button :aria-label="undefined" />',
  '<v-icon-button :loading="busy">Copy</v-icon-button>',
  '<button title="Delete"><i-lucide-trash /></button>',
  '<button><svg aria-hidden="true" /></button>',
])('rejects unnamed controls in any template branch: %s', markup => {
  expect(missingNames('fixture.vue', `<template><div v-if="shown">${markup}</div></template>`)).toHaveLength(1)
})

it('requires a real accessible name for icon-only controls and selection checkboxes', () => {
  const missing = vueFiles('src').flatMap(file => missingNames(file, readFileSync(file, 'utf8')))
  expect(missing, missing.join('\n')).toEqual([])
})

it('makes the accessible label a required component prop', () => {
  expect(VIconButton.props.ariaLabel).toMatchObject({ type: String, required: true })
})

it('preserves the caller name, toggle and loading state while the icon changes', async () => {
  const label = ref('Refresh')
  const loading = ref(false)
  const pressed = ref(false)
  const component = clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
  const view = renderView({ setup: () => () => h(component, {
    'aria-label': label.value, 'aria-pressed': pressed.value, loading: loading.value,
  }, { default: () => h('i-test-icon') }) }, {}, { VCircularProgress: { render: () => h('i-spinner') } })
  const button = () => nodes(view.root).find(node => node.tag === 'button')!
  try {
    expect(button().props['aria-label']).toBe('Refresh')
    expect(button().props['aria-pressed']).toBe(false)
    label.value = '刷新'
    pressed.value = true
    loading.value = true
    await nextTick()
    expect(button().props['aria-label']).toBe('刷新')
    expect(button().props['aria-pressed']).toBe(true)
    expect(button().props.disabled).toBe(true)
    expect(button().props['aria-busy']).toBe(true)
  } finally { view.unmount() }
})

it('leaves aria-labelledby and meaningful button text intact', () => {
  const component = clientTemplate(VIconButton, 'src/components/base/VIconButton.vue')
  const view = renderView({ render: () => h('section', [
    h(component, { ariaLabel: 'Open file', 'aria-labelledby': 'action-title' }, { default: () => h('i-test-icon') }),
    h(component, { ariaLabel: 'Open' }, { default: () => 'Open' }),
  ]) }, {}, { VCircularProgress: { render: () => h('i-spinner') } })
  try {
    const buttons = nodes(view.root).filter(node => node.tag === 'button')
    expect(buttons[0]?.props['aria-labelledby']).toBe('action-title')
    expect(buttons[1]?.props['aria-label']).toBe('Open')
    expect(content(buttons[1]!)).toBe('Open')
  } finally { view.unmount() }
})

it('names the native checkbox by its visible row title or explicit action', () => {
  const component = clientTemplate(VCheckbox, 'src/components/base/VCheckbox.vue')
  const view = renderView({ render: () => h('section', [
    h(component, { labelledBy: 'row-title', checked: true }),
    h(component, { label: 'Select all', disabled: true }),
  ]) })
  try {
    const inputs = nodes(view.root).filter(node => node.tag === 'input')
    expect(inputs[0]?.props['aria-labelledby']).toBe('row-title')
    expect(inputs[0]?.props.checked).toBe(true)
    expect(inputs[1]?.props['aria-label']).toBe('Select all')
    expect(inputs[1]?.props.disabled).toBe(true)
  } finally { view.unmount() }
})

it('requires intentional alternatives for application-authored images and SVGs', () => {
  const missing: string[] = []
  for (const file of vueFiles('src')) {
    const visit = (node: TemplateChildNode) => {
      if (node.type !== NodeTypes.ELEMENT) return
      if (node.tag === 'img' && attribute(node, 'alt') === undefined
        || node.tag === 'svg' && attribute(node, 'aria-hidden') !== 'true'
          && !hasName(node, 'aria-label') && !hasName(node, 'aria-labelledby')) {
        missing.push(`${file}:${node.loc.start.line} <${node.tag}>`)
      }
      node.children.forEach(visit)
    }
    parse(readFileSync(file, 'utf8')).descriptor.template?.ast?.children.forEach(visit)
  }
  expect(missing, missing.join('\n')).toEqual([])
})

it('hides generated decorative icons but retains explicit image and action semantics', () => {
  const view = renderView({ render: () => h('section', [
    h(CheckIcon),
    h(CheckIcon, { role: 'img', 'aria-label': 'Current device' }),
    h(CheckIcon, { role: 'button', 'aria-label': 'Clear tag', tabindex: 0 }),
    h(CheckIcon, { 'aria-labelledby': 'label' }),
  ]) })
  try {
    const icons = nodes(view.root).filter(node => node.tag === 'svg')
    expect(icons).toHaveLength(4)
    expect(icons[0]?.props['aria-hidden']).toBe('true')
    expect(icons[1]?.props['aria-hidden']).toBeUndefined()
    expect(icons[1]?.props['aria-label']).toBe('Current device')
    expect(icons[2]?.props['aria-hidden']).toBeUndefined()
    expect(icons[2]?.props.role).toBe('button')
    expect(icons[2]?.props.tabindex).toBe(0)
    expect(icons[3]?.props['aria-hidden']).toBeUndefined()
    expect(icons[3]?.props['aria-labelledby']).toBe('label')
  } finally { view.unmount() }
})

it('keeps decorative thumbnails silent and exposes filenames for informative previews', () => {
  const component = clientTemplate(MediaThumbnail, 'src/components/media/MediaThumbnail.vue')
  const view = renderView({ render: () => h('section', [
    h(component, { src: '/folder.jpg' }),
    h(component, { src: '/photo.jpg', alt: 'Weekend photo.jpg' }),
  ]) })
  try {
    const images = nodes(view.root).filter(node => node.tag === 'img')
    expect(images.map(img => img.props.alt)).toEqual(['', 'Weekend photo.jpg'])
  } finally { view.unmount() }
})
