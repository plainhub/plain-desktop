import { expect, it } from 'vitest'
import Virtual from '@/components/virtualscroll/virtual'

function makeList() {
  return new Virtual({
    keeps: 2, estimateSize: 40, buffer: 1,
    slotHeaderSize: 0, slotFooterSize: 0,
    uniqueIds: ['a', 'b', 'c'],
  }, () => {})
}

it('restores a scrolled list after hidden rows report zero height during remeasurement', () => {
  const list = makeList()
  list.saveSize('a', 40)
  list.handleScroll(52)
  list.resetMeasurements()
  list.saveSize('a', 0)
  list.saveSize('b', 0)

  const row = list.getScrollOvers()
  expect(row).toBe(1)
  expect(list.getOffset(row)).toBe(40)

  list.saveSize('a', 44)
  list.saveSize('b', 44)
  list.saveSize('a', 0)
  expect(list.sizes.get('a')).toBe(44)
  expect(list.getOffset(list.getScrollOvers())).toBe(44)
})

it('does not accumulate heights beyond the end of the data', () => {
  const list = makeList()
  expect(list.getOffset(6)).toBe(120)
  expect(list.getOffset(Infinity)).toBe(120)
})
