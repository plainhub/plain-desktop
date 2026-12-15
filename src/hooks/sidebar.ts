function useSidebarResize(direction: 1 | -1, minWidth: number, getWidth: () => number, setWidth: (width: number) => void) {
  return {
    resizeWidth: (event: MouseEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const startWidth = getWidth()
      const move = (event: MouseEvent) => {
        if (!(event.buttons & 1)) return stop()
        setWidth(Math.max(minWidth, startWidth + direction * (event.clientX - startX)))
      }
      function stop() {
        window.removeEventListener('mousemove', move)
        window.removeEventListener('mouseup', stop)
        window.removeEventListener('blur', stop)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', stop)
      window.addEventListener('blur', stop)
    },
  }
}

export const useLeftSidebarResize = (minWidth: number, getWidth: () => number, setWidth: (width: number) => void) =>
  useSidebarResize(1, minWidth, getWidth, setWidth)

export const useRightSidebarResize = (minWidth: number, getWidth: () => number, setWidth: (width: number) => void) =>
  useSidebarResize(-1, minWidth, getWidth, setWidth)
