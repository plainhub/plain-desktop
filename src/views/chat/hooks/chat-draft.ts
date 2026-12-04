import { computed, ref, watch, type Ref } from 'vue'
import { readKeyValue, setKeyValue } from '@/lib/key-values'

export function useChatDraft(chatId: Ref<string>) {
  const draft = ref('')
  let draftVersion = 0
  let draftWrites: Promise<void> | undefined
  const draftKey = computed(() => `chat_input_text:${chatId.value}`)

  watch(draftKey, async (key) => {
    const version = ++draftVersion
    draft.value = ''
    try {
      if (draftWrites) await draftWrites
      if (version !== draftVersion) return
      const value = await readKeyValue(key, '')
      if (version === draftVersion) draft.value = value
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
