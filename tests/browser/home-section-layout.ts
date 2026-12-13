import { createApp, h, nextTick, ref } from 'vue'
import HomeSection from '@/views/home/HomeSection.vue'
import '@/styles/main.scss'
import '@/views/home/HomeView.scss'

const cards = ref(2)
const panel = h('main', { id: 'panel', style: 'width: 1400px; container: panel / inline-size' }, [
  h('div', { class: 'home-sections' }, [
    h(HomeSection, { group: 'tools', title: 'Tools' }, {
      default: () => h('article', { id: 'previous', style: 'height: 120px' }, 'Editor'),
    }),
    h(HomeSection, { group: 'management', title: 'Management' }, {
      default: () => [
        cards.value > 0 ? h('article', { id: 'short', style: 'min-height: 120px' }, 'File index') : null,
        cards.value > 1 ? h('article', { id: 'tall', style: 'min-height: 260px' }, 'Remote access') : null,
      ],
    }),
  ]),
])
createApp({ render: () => panel }).mount('#app')

const panelElement = document.querySelector<HTMLElement>('#panel')!
const management = panelElement.querySelector<HTMLElement>('.home-section--management')!
const title = management.querySelector<HTMLElement>('h2')!
if (title.hasAttribute('id')) {
  throw new Error('Home headings do not need generated IDs')
}
if (!title.classList.contains('section-title') || getComputedStyle(title).textTransform !== 'uppercase') {
  throw new Error('Home headings must use the shared section-title styles')
}
if (!panelElement.querySelector('section > #short') || !panelElement.querySelector('section > #tall')) {
  throw new Error('Home cards must be direct children of their section')
}
const rect = (id: string) => document.querySelector<HTMLElement>('#' + id)!.getBoundingClientRect()
const titleGap = () => rect('short').top - title.getBoundingClientRect().bottom
function checkSectionGap() {
  const gap = title.getBoundingClientRect().top - rect('previous').bottom
  if (gap !== 8) {
    document.body.dataset.gap = String(gap)
    throw new Error(`Expected 8px above the next title, got ${gap}px`)
  }
}
checkSectionGap()
if (titleGap() !== 4) {
  throw new Error('Home titles must be 4px above their cards')
}
if (rect('short').top !== rect('tall').top || rect('short').height !== rect('tall').height) {
  throw new Error('Management cards must share a row and height in a wide panel')
}

if (rect('tall').right !== management.getBoundingClientRect().right) {
  throw new Error('Two management cards must fill the row without spare columns')
}

panelElement.style.width = '420px'
checkSectionGap()
if (titleGap() !== 4 || rect('tall').top - rect('short').bottom !== 12) {
  throw new Error('Compact titles must stay 4px above cards without changing the card gap')
}
if (rect('short').bottom >= rect('tall').top || rect('short').height >= rect('tall').height) {
  throw new Error('Management cards must keep their natural heights when stacked')
}

panelElement.style.width = '900px'
cards.value = 1
await nextTick()
if (rect('short').width !== management.clientWidth) {
  throw new Error('One permitted management card must use the available width')
}
cards.value = 0
await nextTick()
if (management.getBoundingClientRect().height !== 0) {
  throw new Error('A management section with no visible cards must be hidden')
}
document.body.dataset.result = 'pass'
