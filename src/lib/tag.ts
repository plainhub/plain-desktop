export const mediaGroups = {
  AUDIO: 'audios',
  IMAGE: 'images',
  VIDEO: 'videos',
  DOC: 'docs',
} as const

export const names: Record<string, string> = {
  ...mediaGroups,
  NOTE: 'notes',
  FEED_ENTRY: 'feeds',
  SMS: 'messages',
  CALL: 'calls',
  CONTACT: 'contacts',
}
