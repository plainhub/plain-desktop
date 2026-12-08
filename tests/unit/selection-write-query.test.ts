import { expect, it } from 'vitest'
import { selectAllQuery, selectionQueryForWrite } from '@/hooks/list'

it('keeps a missing write selection distinct from an explicitly confirmed select-all delete', () => {
  for (const blank of ['', ' \t\n', '\u00a0']) {
    expect(selectionQueryForWrite(true, blank, ['visible-row'])).toBeUndefined()
    expect(selectionQueryForWrite(false, blank, [])).toBeUndefined()
    expect(selectAllQuery(blank)).toBe('all:true')
  }
  expect(selectionQueryForWrite(false, '', ['row-a', ' '])).toBeUndefined()
  expect(selectionQueryForWrite(false, '', ['row-a', 'row-b'])).toBe('ids:row-a,row-b')
  expect(selectionQueryForWrite(true, ' text:example ', [])).toBe('text:example')
})
