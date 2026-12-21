import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { compile } from 'sass'
import { expect, it } from 'vitest'
import ContactSkeletonItem from '@/views/contacts/ContactSkeletonItem.vue'
import ConversationSkeletonList from '@/views/messages/ConversationSkeletonList.vue'

const css = compile('src/styles/_list.scss').css

it('allows the fixed-width placeholders in the contact grid to shrink inside their columns', async () => {
  const app = createSSRApp(ContactSkeletonItem, { index: 1, isPhone: false })
  app.component('SkeletonItemPhone', () => null)
  const html = await renderToString(app)
  expect(html).toContain('contact-item selectable-card-skeleton')
  expect(html).toContain('class="info"')
  expect(css).toMatch(/\.main-list \.selectable-card-skeleton > \*\s*\{\s*min-inline-size: 0;/)
  expect(css).toMatch(/\.main-list \.selectable-card-skeleton \.skeleton-text\s*\{\s*max-inline-size: 100%;/)
})

it('renders message loading rows with the shared sidebar layout and no thumbnails', async () => {
  const app = createSSRApp(ConversationSkeletonList)
  const html = await renderToString(app)
  expect(html.match(/class="conversation-item selectable-card-skeleton"/g) ?? []).toHaveLength(20)
  expect(css).toMatch(/\.conversation-item\s*\{[^}]*margin: 0 16px 8px/)
  expect(css).toMatch(/\.conversation-item > \.title\s*\{[^}]*display: flex/)
})
