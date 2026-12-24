// Parse comments independently of the raw HTML option.
interface CommentBlockState {
  src: string
  bMarks: number[]
  eMarks: number[]
  tShift: number[]
  sCount: number[]
  blkIndent: number
  line: number
  isEmpty(line: number): boolean
  push(type: string, tag: string, nesting: number): { content: string; children: unknown[] }
}

interface CommentInlineState {
  src: string
  pos: number
  posMax: number
}

export function markdownComments(md: {
  block: { ruler: { before(before: string, name: string, rule: (state: CommentBlockState, start: number, end: number, silent: boolean) => boolean, options: { alt: string[] }): void } }
  inline: { ruler: { before(before: string, name: string, rule: (state: CommentInlineState, silent: boolean) => boolean): void } }
}) {
  md.block.ruler.before('html_block', 'comment_block', (state, start, end, silent) => {
    const lineText = (line: number) => state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line])
    if (state.sCount[start] - state.blkIndent >= 4 || !lineText(start).startsWith('<!--')) return false
    if (silent) return true
    let line = start
    for (; line < end; line++) {
      if (line !== start && state.sCount[line] < state.blkIndent && !state.isEmpty(line)) break
      const text = lineText(line)
      const close = text.indexOf('-->', line === start ? 4 : 0)
      if (close === -1) continue
      const tail = text.slice(close + 3).trim()
      if (tail) {
        state.push('paragraph_open', 'p', 1)
        const token = state.push('inline', '', 0)
        token.content = tail
        token.children = []
        state.push('paragraph_close', 'p', -1)
      }
      line++
      break
    }
    state.line = line
    return true
  }, { alt: ['paragraph', 'reference', 'blockquote'] })

  md.inline.ruler.before('html_inline', 'comment_inline', (state) => {
    if (!state.src.startsWith('<!--', state.pos)) return false
    const close = state.src.indexOf('-->', state.pos + 4)
    if (close === -1 || close + 3 > state.posMax) return false
    state.pos = close + 3
    return true
  })
}
