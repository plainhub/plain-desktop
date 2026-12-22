import { onBeforeUnmount, reactive, ref } from 'vue'
import type { IImgState, IImgWrapperState, IStatus } from '../types'

export const useImage = () => {
  const imgRef = ref<HTMLImageElement>()
  const imgState = reactive<IImgState>({
    width: 0,
    maxScale: 1,
  })

  const setImgSize = () => {
    if (imgRef.value) {
      const { width, naturalWidth } = imgRef.value
      imgState.maxScale = width && naturalWidth ? naturalWidth / width : 1
      imgState.width = width
    }
  }

  return {
    imgRef,
    imgState,
    setImgSize,
  }
}

export const useMouse = (wrapperState: IImgWrapperState, status: IStatus, canMove: (button?: number) => boolean) => {
  let rafId: number
  let ticking = false

  const onMouseDown = (e: MouseEvent) => {
    if (canMove(e.button)) {
      wrapperState.lastX = e.clientX
      wrapperState.lastY = e.clientY
      status.dragging = true
      ticking = false
      e.stopPropagation()
    }
  }

  const onMouseUp = (e: MouseEvent) => {
    if (canMove(e.button)) {
      cancelAnimationFrame(rafId)
    }

    status.dragging = false
    ticking = false
  }

  const onMouseMove = (e: MouseEvent) => {
    if (status.dragging) {
      if (canMove(e.button)) {
        if (ticking) return
        ticking = true

        rafId = requestAnimationFrame(() => {
          const { top, left, lastY, lastX } = wrapperState
          wrapperState.top = top - lastY + e.clientY
          wrapperState.left = left - lastX + e.clientX
          wrapperState.lastX = e.clientX
          wrapperState.lastY = e.clientY
          ticking = false
        })
      } else {
        // for calculating the tolerance
        wrapperState.lastX = e.clientX
        wrapperState.lastY = e.clientY
      }
    }
    e.stopPropagation()
  }

  return {
    onMouseDown,
    onMouseUp,
    onMouseMove,
  }
}

function pinch(a: Touch, b: Touch) {
  return {
    clientX: (a.clientX + b.clientX) / 2,
    clientY: (a.clientY + b.clientY) / 2,
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
  }
}

type Point = Pick<Touch, 'clientX' | 'clientY'>

export function useTouch(
  image: IImgState,
  view: IImgWrapperState,
  status: IStatus,
  actions: {
    isImage: () => boolean
    navigate: (dx: number) => void
    details: () => void
    close: () => void
    toggle: () => void
    fit: () => void
  },
) {
  let start: Touch | undefined
  let previous: ReturnType<typeof pinch> | undefined
  let moved = false
  let startedAt = 0
  let lastTap: Touch | undefined
  let timer: ReturnType<typeof setTimeout>

  function clearTap() {
    clearTimeout(timer)
    lastTap = undefined
  }

  function onTouchCancel() {
    clearTap()
    start = previous = undefined
    moved = status.dragging = status.gesturing = false
  }
  onBeforeUnmount(onTouchCancel)

  // Keep the same image point under the moving midpoint, even after a pan.
  function zoomAt(stage: HTMLElement, from: Point, to: Point, scale: number) {
    if (scale <= 1) return actions.fit()
    const rect = stage.getBoundingClientRect()
    const ratio = scale / view.scale
    const x = from.clientX - rect.left - rect.width / 2
    const y = from.clientY - rect.top - rect.height / 2
    view.left = x + (view.left - x) * ratio + to.clientX - from.clientX
    view.top = y + (view.top - y) * ratio + to.clientY - from.clientY
    view.scale = scale
  }

  function onTouchStart(event: TouchEvent) {
    const { touches } = event
    if (touches.length > 1) {
      start = touches[0]
      clearTap()
      moved = true
      status.dragging = false
      status.gesturing = true
      previous = actions.isImage() && touches.length === 2 ? pinch(touches[0], touches[1]) : undefined
    } else {
      clearTimeout(timer)
      startedAt = event.timeStamp
      start = touches[0]
      moved = false
      status.dragging = actions.isImage() && view.scale !== 1
      view.lastX = start.clientX
      view.lastY = start.clientY
    }
  }

  function onTouchMove({ touches, currentTarget }: TouchEvent) {
    const first = touches[0]
    if (!first || !start) return
    if (status.gesturing) {
      if (!previous || touches.length !== 2) return
      const next = pinch(first, touches[1])
      if (previous.distance) {
        const scale = Math.min(Math.max(4, image.maxScale * 1.5), view.scale * next.distance / previous.distance)
        zoomAt(currentTarget as HTMLElement, previous, next, scale)
      }
      previous = next
    } else {
      if (Math.hypot(first.clientX - start.clientX, first.clientY - start.clientY) > 8) moved = true
      if (status.dragging && moved) {
        view.left += first.clientX - view.lastX
        view.top += first.clientY - view.lastY
        view.lastX = first.clientX
        view.lastY = first.clientY
      }
    }
  }

  function onTouchEnd(event: TouchEvent) {
    const { touches, changedTouches, currentTarget } = event
    if (touches.length) {
      if (status.gesturing && touches.length === 1) {
        onTouchStart(event)
        status.gesturing = false
        moved = true
        previous = undefined
        if (!status.dragging) start = undefined
      }
      return
    }
    const end = changedTouches[0]
    if (!start || !end) return onTouchCancel()
    const dx = end.clientX - start.clientX
    const dy = end.clientY - start.clientY
    const tap = !moved && event.timeStamp - startedAt < 400 && Math.hypot(dx, dy) <= 8
    const swipe = !status.dragging && !status.gesturing && view.scale === 1
    const double = lastTap && Math.hypot(end.clientX - lastTap.clientX, end.clientY - lastTap.clientY) < 32
    onTouchCancel()
    if (tap) {
      if (!actions.isImage()) return actions.toggle()
      if (double) return zoomAt(currentTarget as HTMLElement, end, end, view.scale === 1 ? 2 : 1)
      lastTap = end
      timer = setTimeout(() => {
        clearTap()
        actions.toggle()
      }, 280)
    } else if (swipe) {
      if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy) * 1.3) actions.navigate(dx)
      if (Math.abs(dy) >= 64 && Math.abs(dy) > Math.abs(dx) * 1.3) {
        if (dy < 0) actions.details()
        else actions.close()
      }
    }
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
