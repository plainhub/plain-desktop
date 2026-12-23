import { parseDocument } from 'htmlparser2'
import { isVideo } from './video-file'

export function isNoteVideo(file: File) {
  return file.type.startsWith('video/') || isVideo(file.name)
}

export function isNoteMedia(file: File) {
  return file.type.startsWith('image/') || isNoteVideo(file)
}

export function videoExtension(type: string) {
  if (type === 'video/quicktime') return 'mov'
  if (type === 'video/x-matroska') return 'mkv'
  return type.match(/^video\/([a-z0-9]+)$/i)?.[1] ?? 'mp4'
}

export function isVideoEmbed(link: string, alt: string) {
  return isVideo(link.split(/[?#]/, 1)[0]) || (link.startsWith('fid:') && alt === 'video')
}

// Older notes place the width immediately after the Markdown image.
export const widthSuffix = /^\{width=((?:100|[1-9]\d?)%)\}/

// Match only the media elements we support. Never pass raw HTML to the renderer.
const htmlMedia = /^(?:<img\b[^<>\r\n]*>|<video\b[^<>\r\n]*>\s*<\/video>)/i
const attributes = new Set(['src', 'width', 'alt', 'title', 'controls', 'aria-label', 'playsinline', 'preload'])

export function readHtmlMedia(source: string) {
  const raw = source.match(htmlMedia)?.[0]
  if (!raw) return
  const node = parseDocument(raw).children[0]
  if (!node || !('attribs' in node) || !['img', 'video'].includes(node.name)) return
  const attrs = node.attribs
  if (!attrs.src || Object.keys(attrs).some(key => !attributes.has(key))) return
  const width = attrs.width || ''
  if (width && !/^(?:[1-9]\d{0,4}|(?:100|[1-9]\d?)%)$/.test(width)) return
  const video = node.name === 'video'
  const alt = video ? attrs['aria-label'] || 'video' : attrs.alt || ''
  return { raw, video, link: attrs.src, alt, title: attrs.title || '', width }
}

export function parseNoteMedia(source: string) {
  const html = readHtmlMedia(source)
  if (html && html.raw === source) {
    const { link, alt, title, width, video } = html
    return { link, alt, title, video, width: width && !width.endsWith('%') ? width + 'px' : width }
  }
  const suffix = source.slice(source.lastIndexOf(')') + 1)
  const width = suffix.match(widthSuffix)
  if (suffix && width?.[0] !== suffix) return
  const md = source.slice(0, source.length - suffix.length).match(/^!\[([^\]]*)\]\(([^\s)]+)(?:\s+"([^"]*)")?\)$/)
  if (!md) return
  const [, alt, link, title = ''] = md
  return { link, alt, video: isVideoEmbed(link, alt), width: width?.[1] || '', title }
}

function attr(value: string) {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

export function mediaHtml(link: string, video: boolean, width = '', alt = '', title = '') {
  const src = 'src="' + attr(link) + '"' + (width ? ' width="' + width + '"' : '')
  const caption = title ? ' title="' + attr(title) + '"' : ''
  if (video) {
    const label = alt && alt !== 'video' ? ' aria-label="' + attr(alt) + '"' : ''
    return '<video ' + src + label + caption + ' controls></video>'
  }
  return '<img ' + src + (alt ? ' alt="' + attr(alt) + '"' : '') + caption + ' />'
}

export function withMediaWidth(source: string, percent: number) {
  const media = parseNoteMedia(source)
  if (!media) return source
  const width = Math.round(Math.max(1, Math.min(100, percent))) + '%'
  return mediaHtml(media.link, media.video, width, media.alt, media.title)
}
