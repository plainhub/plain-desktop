import { AppFeatureType } from '@/lib/app-feature.generated'

export const HOME_CARD_GROUPS = [
  { id: 'content', titleKey: 'content' },
  { id: 'tools', titleKey: 'tools' },
  { id: 'management', titleKey: 'home_management' },
] as const

export type HomeCardGroup = (typeof HOME_CARD_GROUPS)[number]['id']

const groupByCardId: Partial<Record<AppFeatureType | 'file_index' | 'remote_access', HomeCardGroup>> = {
  [AppFeatureType.CALL_PHONE]: 'tools',
  [AppFeatureType.SCREEN_MIRROR]: 'tools',
  [AppFeatureType.HARDWARE_SHARING]: 'tools',
  [AppFeatureType.CAMERA]: 'tools',
  [AppFeatureType.CMD]: 'tools',
  [AppFeatureType.IMAGE_EDITOR]: 'tools',
  file_index: 'management',
  remote_access: 'management',
}

export function groupHomeCards<T extends { id: keyof typeof groupByCardId }>(cards: readonly T[]) {
  const groups: Record<HomeCardGroup, T[]> = { content: [], tools: [], management: [] }
  for (const card of cards) groups[groupByCardId[card.id] ?? 'content'].push(card)
  return HOME_CARD_GROUPS.flatMap((group) => {
    const items = groups[group.id]
    return items.length ? [{ ...group, items }] : []
  })
}
