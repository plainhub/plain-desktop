import { onMounted, onUnmounted, ref } from 'vue'
import emitter from '@/plugins/eventbus'

export function useTransferFeedback() {
  const target = ref<HTMLElement>()
  const receipt = ref<HTMLElement>()
  let origin: { x: number; y: number } | undefined

  function remember(event: MouseEvent) {
    if (!event.isTrusted) return
    if (event.detail || event.type === 'drop') origin = { x: event.clientX, y: event.clientY }
    else if (event.target instanceof Element) anchor(event.target.getBoundingClientRect())
  }
  function anchor(rect: DOMRect) {
    origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
  }

  function accepted() {
    const chip = receipt.value
    const icon = target.value
    if (!chip || !icon) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    const point = origin
    origin = undefined
    if (point) {
      const x = Math.max(8, Math.min(point.x - chip.offsetWidth / 2, window.innerWidth - chip.offsetWidth - 8))
      const y = Math.max(8, Math.min(point.y - chip.offsetHeight / 2, window.innerHeight - chip.offsetHeight - 8))
      chip.style.left = x + 'px'
      chip.style.top = y + 'px'
      chip.getAnimations({ subtree: true }).forEach(animation => animation.cancel())
      chip.animate(reduced ? [{ opacity: 1 }, { opacity: 1 }] : [
        { opacity: 0, transform: 'scale(.93)' },
        { opacity: 1, transform: 'scale(1)', offset: .17 },
        { opacity: 1, offset: .77 },
        { opacity: 0 },
      ], 880)
      if (!reduced) chip.querySelector('path')!.animate(
        [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }],
        { duration: 280, delay: 64, fill: 'backwards', easing: 'cubic-bezier(.2,.75,.24,1)' },
      )
    }
    if (reduced) return
    icon.getAnimations().forEach(animation => animation.cancel())
    icon.animate([
      { transform: 'scale(1)', boxShadow: '0 0 0 0 var(--md-sys-color-primary-container)' },
      { transform: 'scale(1.07)', offset: .42 },
      { transform: 'scale(1)', boxShadow: '0 0 0 16px transparent' },
    ], { duration: 560, delay: point ? 480 : 0, easing: 'cubic-bezier(.2,.75,.24,1)' })
  }

  onMounted(() => {
    document.addEventListener('click', remember, true)
    document.addEventListener('drop', remember, true)
    emitter.on('transfer_origin', anchor)
    emitter.on('transfer_accepted', accepted)
  })
  onUnmounted(() => {
    document.removeEventListener('click', remember, true)
    document.removeEventListener('drop', remember, true)
    emitter.off('transfer_origin', anchor)
    emitter.off('transfer_accepted', accepted)
  })
  return { target, receipt, accepted }
}
