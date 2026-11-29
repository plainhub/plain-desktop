import { inject, type Ref } from 'vue'

export function useCompactLayout() {
  return inject<Readonly<Ref<boolean>>>('compactLayout')!
}
