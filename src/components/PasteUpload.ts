import { defineComponent, onActivated, onDeactivated, onMounted, onUnmounted, type PropType } from 'vue'
import { storeToRefs } from 'pinia'
import { useTempStore } from '@/stores/temp'
import { pasteToUpload } from '@/hooks/upload'
import { isEditableTarget } from '@/lib/dom'

export default defineComponent({
  props: {
    dir: { type: String, required: true },
    accept: { type: Function as PropType<(name: string) => boolean>, default: undefined },
  },
  setup(props) {
    const { uploads } = storeToRefs(useTempStore())

    function paste(event: ClipboardEvent) {
      if (event.defaultPrevented || isEditableTarget(event.target)) return
      if (document.querySelector('.v-modal-backdrop, .lightbox, [role="dialog"], dialog[open]')) return
      pasteToUpload(event, props.dir, uploads, props.accept)
    }

    function listen() { document.addEventListener('paste', paste) }
    function stop() { document.removeEventListener('paste', paste) }
    onMounted(listen)
    onActivated(listen)
    onDeactivated(stop)
    onUnmounted(stop)
    return () => null
  },
})
