import { expect, it } from 'vitest'
import data from '@/lib/data/emoji-shortcodes-iamcal.json'
import { getEmojiSuggestions, replaceCompletedEmojiShortcode } from '@/lib/emoji-shortcodes'

it('preserves emoji aliases, presentation and caret position for completed shortcodes', () => {
  for (const [name, emoji] of [['+1', '👍'], ['ThumbsUp', '👍'], ['heart', '❤️'], ['female-technologist', '👩‍💻']]) {
    const prefix = `ok :${name}:`
    expect(replaceCompletedEmojiShortcode(prefix + '!', prefix.length), name).toEqual({ value: 'ok ' + emoji + '!', caret: 3 + emoji.length })
  }
  expect(replaceCompletedEmojiShortcode(':constructor:', 13)).toBeNull()
  expect(replaceCompletedEmojiShortcode('word:joy:', 9)).toBeNull()
})

it('keeps popular and exact emoji matches first', () => {
  expect(getEmojiSuggestions('', 2).map(item => item.shortcode)).toEqual(['thumbsup', 'heart'])
  expect(getEmojiSuggestions('HEART', 1)).toEqual([{ shortcode: 'heart', emoji: '❤️' }])
})

it('ships ready-to-use shortcodes without hex decoding or alias expansion', () => {
  expect(Object.keys(data)).toHaveLength(1972)
  for (const [name, emoji] of Object.entries(data)) {
    expect(name).toMatch(/^[a-z0-9_+-]{1,64}$/)
    expect(replaceCompletedEmojiShortcode(`:${name}:`, name.length + 2)?.value).toBe(emoji)
  }
})
