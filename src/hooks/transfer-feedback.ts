import { onMounted, onUnmounted, ref } from 'vue'
import emitter from '@/plugins/eventbus'

export function useTransferFeedback() {
  const target = ref<HTMLElement>()

  function accepted() {
    const icon = target.value
    if (!icon || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    icon.getAnimations().forEach(animation => animation.cancel())
    icon.animate([
      { transform: 'scale(1)', boxShadow: '0 0 0 0 var(--md-sys-color-primary-container)' },
      { transform: 'scale(1.07)', offset: .42 },
      { transform: 'scale(1)', boxShadow: '0 0 0 16px transparent' },
    ], { duration: 560, easing: 'cubic-bezier(.2,.75,.24,1)' })
  }

  onMounted(() => emitter.on('transfer_accepted', accepted))
  onUnmounted(() => emitter.off('transfer_accepted', accepted))
  return { target, accepted }
}
