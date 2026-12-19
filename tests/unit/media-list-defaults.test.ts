import { expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useMainStore } from '@/stores/main'

it('defaults images and videos to infinite scroll grouped by taken time, audios to A-Z and docs to newest, all with infinite scroll', () => {
  setActivePinia(createPinia())
  const store = useMainStore()
  expect({ groupBy: store.imagesGroupBy, scrollPaging: store.imagesScrollPaging }).toEqual({ groupBy: 'TAKEN_AT', scrollPaging: true })
  expect({ groupBy: store.videosGroupBy, scrollPaging: store.videosScrollPaging }).toEqual({ groupBy: 'TAKEN_AT', scrollPaging: true })
  expect({ sortBy: store.audioSortBy, scrollPaging: store.audiosScrollPaging }).toEqual({ sortBy: 'TITLE_ASC', scrollPaging: true })
  expect({ sortBy: store.docSortBy, scrollPaging: store.docsScrollPaging }).toEqual({ sortBy: 'UPDATED_AT_DESC', scrollPaging: true })
})
