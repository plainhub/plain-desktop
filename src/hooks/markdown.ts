import { isVideoEmbed, widthSuffix, readHtmlMedia } from '@/lib/note-media'
import { createMarkdown } from '@/lib/markdown-renderer'
import type { Ref } from 'vue'
import { parseDocument } from 'htmlparser2'
import { getFileUrlByPath } from '@/lib/api/file'
import { slugifyHeading } from '@/lib/md-editor'
import { highlightCode, preloadCodeLanguages } from '@/lib/md-code-highlight'

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'])
const BLOCKED_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'base', 'meta', 'link', 'form', 'style'])
const SAFE_HREF_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:'])
const SAFE_IMG_PROTOCOLS = new Set(['http:', 'https:', 'blob:', 'plain-resource:'])
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,[a-z0-9+/=\s]+$/i
const SAFE_FID_RE = /^[a-zA-Z0-9._-]+$/

function escapeAttr(v: string): string {
  return v.replace(/&/g, '&amp;').replace(/"/g, '&quot;')
}

function sanitizeAppRelativePath(raw: string): string | null {
  if (!raw || raw.includes('\0') || raw.includes('\\') || raw.startsWith('/')) return null
  const [pathOnly] = raw.split(/[?#]/)
  if (!pathOnly) return null
  const rawSegments = pathOnly.split('/')
  if (rawSegments.some((seg) => !seg || seg === '.' || seg === '..')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(pathOnly)
  } catch {
    return null
  }
  if (!decoded || decoded.includes('\0') || decoded.includes('\\') || decoded.startsWith('/')) return null
  const decodedSegments = decoded.split('/')
  if (decodedSegments.some((seg) => !seg || seg === '.' || seg === '..')) return null
  return decodedSegments.join('/')
}

function isSafeFid(raw: string): boolean {
  return !!raw && SAFE_FID_RE.test(raw) && raw !== '.' && !raw.includes('..')
}

function isSafeUrl(raw: string, kind: 'href' | 'src'): boolean {
  const cleaned = raw.replace(/[\u0000-\u0020]+/g, '').trim()
  if (!cleaned) return false
  if (kind === 'href' && cleaned.startsWith('#')) return true
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) return true
  const schemeMatch = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/)
  if (!schemeMatch) {
    return !cleaned.startsWith('//')
  }
  const protocol = schemeMatch[1].toLowerCase() + ':'
  if (kind === 'href') return SAFE_HREF_PROTOCOLS.has(protocol)
  if (SAFE_IMG_PROTOCOLS.has(protocol)) return true
  return protocol === 'data:' && SAFE_DATA_IMAGE_RE.test(cleaned)
}

function renderNode(node: any): string {
  if (node.type === 'text') return (node.data ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  if (node.type === 'comment') return '<!--' + (node.data ?? '').replace(/-->/g, '--\u003e') + '-->'
  if (!node.name) return renderNodes(node.children ?? [])
  const safeName = String(node.name).replace(/[^a-zA-Z0-9-]/g, '').toLowerCase()
  if (!safeName || BLOCKED_TAGS.has(safeName)) return ''
  const attrs = node.attribs
    ? Object.entries(node.attribs)
        .filter(([k]) => {
          const name = k.toLowerCase()
          return /^[a-z][a-z0-9:_-]*$/.test(name) && !name.startsWith('on') && name !== 'srcdoc'
        })
        .map(([k, v]) => ' ' + k + '="' + escapeAttr(String(v)) + '"')
        .join('')
    : ''
  if (VOID_TAGS.has(safeName)) return '<' + safeName + attrs + '>'
  return '<' + safeName + attrs + '>' + renderNodes(node.children ?? []) + '</' + safeName + '>'
}

function renderNodes(nodes: any[]): string {
  return nodes.map(renderNode).join('')
}

function textContentOf(node: any): string {
  if (node.type === 'text') return node.data ?? ''
  return (node.children ?? []).map(textContentOf).join('')
}

interface MediaInlineState {
  src: string
  pos: number
  posMax: number
  pending: string
  tokens: Array<{ type: string; attrSet(name: string, value: string): void }>
  push(type: string, tag: string, nesting: number): { attrSet(name: string, value: string): void }
}

function useMarkdownRenderer(
  app: Ref<{ appDir: string }>,
  urlTokenKey: Ref<Uint8Array | null>,
  options: { allowInternalLinks: boolean },
) {
  const md = createMarkdown(false, { throwOnError: false, errorColor: '#cc0000' }, highlightCode)

  if (options.allowInternalLinks) {
    md.inline.ruler.before('text', 'note_width', (state: MediaInlineState, silent: boolean) => {
      if (silent || state.src[state.pos] !== '{' || state.pending) return false
      const prev = state.tokens[state.tokens.length - 1]
      if (prev?.type !== 'image') return false
      const match = state.src.slice(state.pos, state.posMax).match(widthSuffix)
      if (!match) return false
      prev.attrSet('width', match[1])
      state.pos += match[0].length
      return true
    })
    md.inline.ruler.before('html_inline', 'note_media', (state: MediaInlineState, silent: boolean) => {
      if (state.src[state.pos] !== '<') return false
      const media = readHtmlMedia(state.src.slice(state.pos, state.posMax))
      if (!media) return false
      if (!silent) {
        const token = state.push('note_media', 'img', 0)
        token.attrSet('src', media.link)
        token.attrSet('alt', media.alt)
        token.attrSet('data-note-media', media.video ? 'video' : 'image')
        if (media.title) token.attrSet('title', media.title)
        if (media.width) token.attrSet('width', media.width)
      }
      state.pos += media.raw.length
      return true
    })
  }

  const resolveLink = (link: string, kind: 'href' | 'src'): string | null => {
    const trimmed = link.trim()
    if (trimmed.startsWith('app://')) {
      if (!options.allowInternalLinks || !app.value.appDir) return null
      const rel = sanitizeAppRelativePath(trimmed.slice('app://'.length))
      if (!rel) return null
      return getFileUrlByPath(urlTokenKey.value, app.value.appDir + '/' + rel)
    }
    if (trimmed.startsWith('fid:')) {
      if (!options.allowInternalLinks) return null
      const id = trimmed.slice('fid:'.length)
      if (!isSafeFid(id)) return null
      return getFileUrlByPath(urlTokenKey.value, 'fid:' + id)
    }
    return isSafeUrl(trimmed, kind) ? trimmed : null
  }

  return {
    render: async (source: string) => {
      await preloadCodeLanguages(source)
      const dom = parseDocument(md.render(source), { recognizeCDATA: true, recognizeSelfClosing: true })
      const seen = new Map<string, number>()
      function visit(nodes: typeof dom.children) {
        for (const node of nodes) {
          if (!('attribs' in node)) continue
          const attrs = node.attribs
          if (node.name === 'img' && attrs.src) {
            const resolved = resolveLink(attrs.src, 'src')
            const kind = attrs['data-note-media']
            delete attrs['data-note-media']
            const video = kind ? kind === 'video' : isVideoEmbed(attrs.src, attrs.alt)
            if (resolved && options.allowInternalLinks && video) {
              node.name = 'video'
              node.attribs = { src: resolved, controls: '', playsinline: '', preload: 'metadata' }
              if (attrs.alt) node.attribs['aria-label'] = attrs.alt
              if (attrs.title) node.attribs.title = attrs.title
              if (attrs.width) node.attribs.width = attrs.width
            } else if (resolved) {
              if (resolved !== attrs.src) attrs['data-attachment'] = ''
              attrs.src = resolved
            } else delete attrs.src
            const width = attrs.width
            if (width && /^(?:[1-9]\d{0,4}|(?:100|[1-9]\d?)%)$/.test(width)) {
              node.attribs.style = 'width:' + width + (width.endsWith('%') ? '' : 'px') + ';max-height:none'
            }
          }
          if (node.name === 'a' && attrs.href) {
            const resolved = resolveLink(attrs.href, 'href')
            if (resolved) attrs.href = resolved
            else delete attrs.href
          }
          if (/^h[1-6]$/.test(node.name)) {
            const base = slugifyHeading(textContentOf(node)) || 'heading'
            const count = seen.get(base) ?? 0
            seen.set(base, count + 1)
            attrs.id = count === 0 ? base : base + '-' + count
          }
          visit(node.children)
        }
      }
      visit(dom.children)
      return renderNodes(dom.children)
    },
  }
}

export function useMarkdown(app: Ref<{ appDir: string }>, urlTokenKey: Ref<Uint8Array | null>) {
  return useMarkdownRenderer(app, urlTokenKey, { allowInternalLinks: true })
}

export function useSafeMarkdown(app: Ref<{ appDir: string }>, urlTokenKey: Ref<Uint8Array | null>) {
  return useMarkdownRenderer(app, urlTokenKey, { allowInternalLinks: false })
}
