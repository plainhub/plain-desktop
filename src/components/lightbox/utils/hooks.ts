import { reactive, ref } from 'vue'
import type { IImgState, IImgWrapperState, IStatus } from '../types'

export function getDistance(p1: Touch, p2: Touch) {
  const x = p1.clientX - p2.clientX
  const y = p1.clientY - p2.clientY
  return Math.sqrt(x * x + y * y)
}

export const useImage = () => {
  const imgRef = ref<HTMLImageElement>()
  const imgState = reactive<IImgState>({
    width: 0,
    height: 0,
    naturalWidth: 0,
    naturalHeight: 0,
    maxScale: 1,
  })

  const setImgSize = () => {
    if (imgRef.value) {
      const { width, height, naturalWidth, naturalHeight } = imgRef.value
      imgState.maxScale = naturalWidth / width
      imgState.naturalWidth = naturalWidth
      imgState.naturalHeight = naturalHeight
      imgState.width = width
      imgState.height = height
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
      wrapperState.initX = wrapperState.lastX = e.clientX
      wrapperState.initY = wrapperState.lastY = e.clientY
      status.dragging = true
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

export const useTouch = (
  imgState: IImgState,
  wrapperState: IImgWrapperState,
  status: IStatus,
  isSwipeEnabled: () => boolean,
  onSwipe: (dx: number) => void,
) => {
  let start: Touch | undefined
  let previousDistance = 0
  let frame = 0
  let swipe = false

  function onTouchCancel() {
    cancelAnimationFrame(frame)
    frame = 0
    start = undefined
    swipe = status.dragging = status.gesturing = false
  }

  function onTouchStart(event: TouchEvent) {
    const { touches } = event
    const first = touches[0]
    if (!first) return
    if (touches.length > 1) {
      swipe = status.dragging = false
      status.gesturing = true
      previousDistance = getDistance(first, touches[1])
    } else {
      start = first
      swipe = isSwipeEnabled() && wrapperState.scale <= 1
      status.dragging = isSwipeEnabled() && !swipe
      wrapperState.lastX = first.clientX
      wrapperState.lastY = first.clientY
    }
    event.stopPropagation()
  }

  function onTouchMove({ touches }: TouchEvent) {
    const first = touches[0]
    if (!first || (!status.gesturing && !(start && status.dragging))) return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => {
      if (status.gesturing && touches.length > 1) {
        const distance = getDistance(first, touches[1])
        const scale = wrapperState.scale + (distance - previousDistance) / imgState.width * 1.3
        if (scale > 0.5 && scale < imgState.maxScale * 1.5) wrapperState.scale = scale
        previousDistance = distance
      } else if (status.dragging) {
        wrapperState.left += first.clientX - wrapperState.lastX
        wrapperState.top += first.clientY - wrapperState.lastY
        wrapperState.lastX = first.clientX
        wrapperState.lastY = first.clientY
      }
    })
  }

  function onTouchEnd({ touches, changedTouches }: TouchEvent) {
    if (touches.length || (!start && !status.gesturing)) return
    const end = changedTouches[0]
    const dx = start && end ? end.clientX - start.clientX : 0
    const dy = start && end ? end.clientY - start.clientY : 0
    const navigate = swipe && isSwipeEnabled() && Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(dy)
    onTouchCancel()
    if (navigate) onSwipe(dx)
  }

  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel }
}
