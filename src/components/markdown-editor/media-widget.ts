import { EditorView, WidgetType } from '@codemirror/view'
import { isolateHistory } from '@codemirror/commands'
import { i18n } from '@/plugins/i18n'
import { withMediaWidth } from '@/lib/note-media'

export class MediaWidget extends WidgetType {
  constructor(
    readonly inner: WidgetType,
    readonly from: number,
    readonly source: string,
    readonly width: string,
  ) {
    super()
  }

  eq(other: MediaWidget) {
    return this.from === other.from && this.source === other.source
  }

  // Reuse the player while resizing, including on undo/redo.
  updateDOM(frame: HTMLElement, _view: EditorView, previous: this) {
    if (this.inner.constructor !== previous.inner.constructor || !this.inner.eq(previous.inner)) return false
    Object.assign(frame, { media: this })
    frame.style.width = this.width
    return true
  }

  toDOM(view: EditorView) {
    const frame = Object.assign(document.createElement('span'), { media: this })
    frame.className = 'cm-note-media'
    frame.style.width = this.width
    const handle = document.createElement('span')
    handle.className = 'cm-note-resize'
    handle.tabIndex = 0
    handle.setAttribute('role', 'slider')
    handle.setAttribute('aria-label', i18n.global.t('resize'))
    frame.append(this.inner.toDOM(view), handle)

    const measure = () => {
      const bounds = frame.getBoundingClientRect()
      const line = frame.parentElement!
      const style = getComputedStyle(line)
      const available = line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return { start: bounds.width, available: Math.max(1, available) }
    }
    const commit = (percent: number) => {
      const { from, source } = frame.media
      const to = from + source.length
      if (view.state.sliceDoc(from, to) !== source) return
      const insert = withMediaWidth(source, percent)
      if (insert !== source) view.dispatch({
        changes: { from, to, insert },
        annotations: isolateHistory.of('full'),
      })
    }
    handle.onmousedown = event => event.preventDefault()
    handle.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary) return
      event.preventDefault()
      event.stopPropagation()
      const { start, available } = measure()
      const x = event.clientX
      let percent: number | undefined
      handle.setPointerCapture(event.pointerId)
      frame.classList.add('resizing')
      handle.onpointermove = move => {
        if (move.pointerId !== event.pointerId) return
        const px = Math.max(Math.min(64, start), start + move.clientX - x)
        percent = Math.max(1, Math.min(100, Math.round(px / available * 100)))
        frame.style.width = percent + '%'
        handle.setAttribute('aria-valuenow', String(percent))
        view.requestMeasure()
      }
      handle.onlostpointercapture = () => {
        frame.classList.remove('resizing')
        frame.style.width = frame.media.width
        handle.onpointermove = handle.onpointerup = null
        view.requestMeasure()
      }
      handle.onpointerup = up => {
        if (up.pointerId === event.pointerId && percent !== undefined) commit(percent)
      }
    }
    handle.onfocus = () => {
      const { start, available } = measure()
      handle.setAttribute('aria-valuenow', String(Math.round(100 * start / available)))
    }
    handle.onkeydown = event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      const { start, available } = measure()
      commit(100 * start / available + (event.key === 'ArrowLeft' ? -5 : 5))
    }
    return frame
  }
}
