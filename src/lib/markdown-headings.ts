// Generate GitHub-style heading anchors from rendered heading text.
export function slugifyHeading(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}_ -]/gu, '').replace(/ /g, '-')
}

export function createHeadingSlugger() {
  const used = new Map<string, number>()
  return (text: string) => {
    const base = slugifyHeading(text) || 'heading'
    if (!used.has(base)) {
      used.set(base, 0)
      return base
    }
    let suffix = used.get(base)! + 1
    while (used.has(base + '-' + suffix)) suffix++
    const id = base + '-' + suffix
    used.set(base, suffix)
    used.set(id, 0)
    return id
  }
}

export function findHeadingAnchor<T extends { id: string }>(headings: readonly T[], href: string): T | undefined {
  let id: string
  try { id = decodeURIComponent(href.slice(1)) } catch { return }
  const exact = headings.find(heading => heading.id === id)
  if (exact) return exact
  // Keep existing links to unambiguous anchors made by the older slugifier.
  const compatible = headings.filter(heading => heading.id.replace(/_/g, '').replace(/-+/g, '-').replace(/^-+|-+$/g, '') === id)
  return compatible.length === 1 ? compatible[0] : undefined
}
