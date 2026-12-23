export const randomUUID = () => {
  const b = crypto.getRandomValues(new Uint8Array(16))

  // Bitwise AND operation followed by OR operator to modify 6th and 8th elements of the array
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80

  // Lowercasing the result after converting each element in hexadecimal format
  const uuid = bytesToHex(b).toLowerCase()

  // Return the string created by extracting substrings from the given result
  return `${uuid.substring(0, 8)}-${uuid.substring(8, 12)}-${uuid.substring(12, 16)}-${uuid.substring(16, 20)}-${uuid.substring(20)}`
}

export const bytesToHex = (b: Uint8Array): string => {
  let out = ''
  for (let i = 0; i < b.length; i++) {
    out += b[i].toString(16).padStart(2, '0')
  }
  return out
}

export const arrayBufferToHex = (buffer: ArrayBufferLike): string => {
  return bytesToHex(new Uint8Array(buffer))
}

export const base64ToArrayBuffer = (b64: string) => {
  return stringToArrayBuffer(atob(b64))
}

export const stringToArrayBuffer = (str: string) => {
  const byteArray = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) {
    byteArray[i] = str.charCodeAt(i)
  }
  return byteArray
}

export const arrayBufferToBase64 = (buffer: ArrayBufferLike) => {
  let binary = ''
  const bytes = new Uint8Array(buffer)
  const len = bytes.byteLength
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

export const containsChinese = (str: string) => {
  return /[\u3400-\u9FBF]/.test(str)
}

export function encodeBase64(str: string): string {
  if (!str) {
    return ''
  }

  return btoa(encodeURIComponent(str))
}

export function decodeBase64(str: string): string {
  try {
    return decodeURIComponent(atob(str))
  } catch (err) {
    return str
  }
}

const URL_REGEX = /(\b(((https?|ftp):\/\/)|www.)[A-Z0-9+&@#\/%?=~_|!:,.;-]*[-A-Z0-9+&@#\/%=~_|])/gim
const EMAIL_OR_BREAK = /\w+@[a-zA-Z_]+?\.[a-zA-Z]{2,6}|\n\r?/gi

export function splitLinks(text: string) {
  const parts: { text: string; href?: string; email?: boolean }[] = []
  let offset = 0
  const appendText = (end: number) => {
    let start = offset
    for (const match of text.slice(start, end).matchAll(EMAIL_OR_BREAK)) {
      const index = offset + match.index
      if (start < index) parts.push({ text: text.slice(start, index) })
      const value = match[0]
      parts.push(value.startsWith('\n') ? { text: '\n' } : { text: value, href: 'mailto:' + value, email: true })
      start = index + value.length
    }
    if (start < end) parts.push({ text: text.slice(start, end) })
  }
  for (const match of text.matchAll(URL_REGEX)) {
    appendText(match.index)
    parts.push({ text: match[0], href: match[0] })
    offset = match.index + match[0].length
  }
  appendText(text.length)
  return parts
}

export function addLinksToURLs(text: string) {
  return splitLinks(text).map(part => {
    if (part.text === '\n') return '<br />'
    const encoded = encodeHTML(part.text)
    if (part.email) return `<a href="mailto:${encoded}">${encoded}</a>`
    return part.href ? `<a href="${encoded}" target="_blank">${encoded}</a>` : encoded
  }).join('')
}

export function encodeHTML(html: string) {
  return html.replace(/[\u00A0-\u9999<>&'"]/gim, function (i) {
    return '&#' + i.charCodeAt(0) + ';'
  })
}

// Saved previews can end in the middle of a long fid attribute.
const noteMediaPattern = /<video(?=[\s/>])[^<>]*(?:>\s*<\/video>|>|$)|<img(?=[\s/>])[^<>]*(?:>|$)|!\[([^\]\r\n]*)\](?:\(([^)\r\n]*)\)|\[[^\]\r\n]*\])(?:\{width=\d+%\})?/gi

export function formatNotePreview(text: string): string {
  return text.replace(noteMediaPattern, (match, alt, link) =>
    /^<video/i.test(match) || (alt === 'video' && link?.startsWith('fid:')) ? '🎬' : '🖼'
  )
}

export function getMarkdownTitle(content: string): string {
  for (const raw of content.split(/\r?\n/)) {
    const line = raw.trim()
    if (line.startsWith('# ')) {
      return formatNotePreview(line.substring(2).trim())
    }
  }
  // Count Unicode code points so the last media icon stays intact.
  let title = ''
  let count = 0
  for (const char of formatNotePreview(content).replace(/\n/g, '').trim()) {
    title += char
    if (++count === 50) break
  }
  return title
}
