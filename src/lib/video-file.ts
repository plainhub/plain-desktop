const videoExtensions = ['.mp4', '.mkv', '.webm', '.avi', '.3gp', '.mov', '.m4v', '.3gpp']

export function isVideo(name: string) {
  const v = name.toLowerCase()
  return videoExtensions.some((it) => v.endsWith(it))
}
