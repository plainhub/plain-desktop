import { computed, getCurrentInstance, nextTick, onActivated, onDeactivated, onScopeDispose, ref, watch, type Ref } from 'vue'
import { readKeyValue, setKeyValue } from '@/lib/key-values'

export function useChatDraft(chatId: Ref<string>) {
  const draft = ref('')
  let draftVersion = 0
  let draftWrites: Promise<void> | undefined
  const draftKey = computed(() => `chat_input_text:${chatId.value}`)
  const active = ref(true)
  if (getCurrentInstance()) {
    onActivated(() => { active.value = true })
    onDeactivated(() => { active.value = false })
  }
  onScopeDispose(() => { draftVersion++ })
  const activeKey = computed(() => active.value ? draftKey.value : null)

  watch(activeKey, async (key) => {
    const version = ++draftVersion
    if (!key) return
    const isCurrent = () => version === draftVersion && key === activeKey.value
    // The shared route updates before KeepAlive deactivates the old page.
    await nextTick()
    if (!isCurrent()) return
    draft.value = ''
    try {
      if (draftWrites) await draftWrites
      if (!isCurrent()) return
      const value = await readKeyValue(key, '')
      if (isCurrent()) draft.value = value
    } catch (error) { console.error('Unable to load chat draft', error) }
  }, { immediate: true })

  return computed({
    get: () => draft.value,
    set: (text: string) => {
      if (text === draft.value) return
      ++draftVersion
      draft.value = text
      const key = draftKey.value
      draftWrites = (draftWrites ?? Promise.resolve()).then(() => setKeyValue(key, text)).catch(console.error)
    },
  })
}
