function useSidebarResize(direction: 1 | -1, minWidth: number, getWidth: () => number, setWidth: (width: number) => void) {
  return {
    resizeWidth: (event: MouseEvent) => {
      event.preventDefault()
      const startX = event.clientX
      const startWidth = getWidth()
      const move = (event: MouseEvent) => {
        setWidth(Math.max(minWidth, startWidth + direction * (event.clientX - startX)))
      }
      const up = () => {
        window.removeEventListener('mousemove', move)
      }
      window.addEventListener('mousemove', move)
      window.addEventListener('mouseup', up, { once: true })
    },
  }
}

export const useLeftSidebarResize = (minWidth: number, getWidth: () => number, setWidth: (width: number) => void) =>
  useSidebarResize(1, minWidth, getWidth, setWidth)

export const useRightSidebarResize = (minWidth: number, getWidth: () => number, setWidth: (width: number) => void) =>
  useSidebarResize(-1, minWidth, getWidth, setWidth)
