import { onMounted, onUnmounted, ref } from 'vue'

export function useTaskFlight() {
  const target = ref<HTMLElement>()
  const flight = ref<HTMLElement>()
  const kind = ref<'zip' | 'download' | 'upload'>('download')
  let origin: { x: number; y: number } | undefined
  function remember(event: MouseEvent) {
    if (event.isTrusted) origin = event.detail ? { x: event.clientX, y: event.clientY } : undefined
  }
  onMounted(() => {
    document.addEventListener('click', remember, true)
    document.addEventListener('drop', remember, true)
  })
  onUnmounted(() => {
    document.removeEventListener('click', remember, true)
    document.removeEventListener('drop', remember, true)
  })

  function fly(type: typeof kind.value) {
    const icon = target.value
    const chip = flight.value
    if (!icon || !chip || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rect = icon.getBoundingClientRect()
    if (!rect.width) return
    kind.value = type
    const x = rect.x + rect.width / 2
    const y = rect.y + rect.height / 2
    const transform = (cx: number, cy: number, size: number) => `translate(${cx - 20}px, ${cy - 20}px) scale(${size})`
    chip.getAnimations().forEach(animation => animation.cancel())
    icon.getAnimations().forEach(animation => animation.cancel())
    if (origin) {
      chip.animate([
        { transform: transform(origin.x, origin.y, .72), opacity: 0 },
        { transform: transform(origin.x, origin.y, 1), opacity: 1, offset: .12 },
        { transform: transform((origin.x + x) / 2, Math.max(24, (origin.y + y) / 2 - 96), .88), opacity: 1 },
        { transform: transform(x, y, .32), opacity: 0 },
      ], { duration: 480, easing: 'ease-in-out' })
    }
    icon.animate([
      { transform: 'scale(1)', boxShadow: '0 0 0 0 transparent' },
      { transform: 'scale(1.2)', boxShadow: '0 0 0 8px var(--md-sys-color-primary-container)' },
      { transform: 'scale(1)', boxShadow: '0 0 0 16px transparent' },
    ], { duration: 320, delay: origin ? 360 : 0 })
  }
  return { target, flight, kind, fly }
}
