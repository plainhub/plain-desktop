import { computed, getCurrentInstance, inject, onActivated, onDeactivated, onMounted, onUnmounted, provide, shallowReactive, watch, type InjectionKey, type Ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { ISource } from '@/components/lightbox/types'
import { getDesktopClientId } from '@/lib/device/client-id'
import { decryptResourceId, resourcePrefix } from '@/lib/api/resource-link'
import { GqlError } from '@/lib/api/gql-error'
import { mediaPageKey, mediaPreviewId, mediaPreviewLocation } from '@/lib/media/preview-route'
import { useTempStore } from '@/stores/temp'
import { showActionError } from '@/hooks/show-action-error'

export interface PreviewSources {
  sources: Readonly<Ref<ISource[]>>
  readOnly?: boolean
  lookup?: Readonly<Ref<((id: string) => Promise<ISource | undefined>) | undefined>>
  loadMore?: () => boolean
}

const providersKey: InjectionKey<Set<PreviewSources>> = Symbol('lightbox sources')

export function useLightboxSources(provider: PreviewSources) {
  if (!getCurrentInstance()) return
  const providers = inject(providersKey, null)
  if (!providers) return
  const register = () => providers.add(provider)
  const unregister = () => providers.delete(provider)
  onMounted(register)
  onActivated(register)
  onDeactivated(unregister)
  onUnmounted(unregister)
}

export function useLightboxRoute() {
  const providers = shallowReactive(new Set<PreviewSources>())
  provide(providersKey, providers)
  const route = useRoute()
  const router = useRouter()
  const store = useTempStore()
  const scope = computed(() => mediaPageKey(route))
  const mediaPage = computed(() => route.meta.group === 'images' || route.meta.group === 'videos')
  const client = () => ({ mode: 'c' as const, id: getDesktopClientId() })
  const id = computed(() => {
    const value = mediaPreviewId(route)
    if (!value || !mediaPage.value) return value
    if (!store.urlTokenKey) return ''
    try {
      return decryptResourceId(store.urlTokenKey, client(), value, 'MEDIA')
    } catch {
      return ''
    }
  })
  let selection = { scope: '', id: '' }
  const ownsLightbox = () => store.lightbox.onNavigate === sync
  function sourceId(source: ISource) {
    if (mediaPage.value) return String(source.data?.id ?? '')
    return bytesToHex(sha256(new TextEncoder().encode(source.previewIdentity ?? (source.path || source.name))))
  }
  function previewValue(source: ISource, identity: string) {
    if (!mediaPage.value) return identity
    const prefix = resourcePrefix(client())
    const fileId = source.fileId
    return fileId?.startsWith(prefix) ? fileId.slice(prefix.length) : ''
  }
  function replacePreview(next: string) {
    void router.replace({ ...mediaPreviewLocation(route, next), state: { mediaPreview: router.options.history.state.mediaPreview } })
  }
  function sync(source?: ISource) {
    if (selection.scope !== scope.value || !mediaPreviewId(route)) return
    if (!source) {
      if (router.options.history.state.mediaPreview) router.back()
      else void router.replace(mediaPreviewLocation(route))
    } else {
      const next = sourceId(source)
      if (next === selection.id) return
      selection.id = next
      replacePreview(previewValue(source, next))
    }
  }
  function show(sources: ISource[], index: number, readOnly = false, loadMore?: () => boolean) {
    selection = { scope: scope.value, id: id.value }
    store.lightbox = { sources, index, visible: true, readOnly, onNavigate: sync, onLoadMore: loadMore }
  }
  function hide() {
    if (!ownsLightbox()) return
    if (store.lightbox.miniPlayer) {
      store.lightbox.onLoadMore = undefined
      return
    }
    store.lightbox.visible = false
    store.lightbox.index = -1
  }
  watch(() => store.lightbox, box => {
    if (!box.visible || box.onNavigate === sync || route.path === '/media-preview') return
    const source = box.sources[box.index]
    if (!source) return
    selection = { scope: scope.value, id: sourceId(source) }
    box.onNavigate = sync
    const value = previewValue(source, selection.id)
    if (id.value) replacePreview(value)
    else void router.push({ ...mediaPreviewLocation(route, value), state: { mediaPreview: true } })
  }, { flush: 'sync' })

  const recovery = computed(() => {
    if (!id.value || (scope.value === selection.scope && id.value === selection.id && ownsLightbox())) return
    let lookup: ((id: string) => Promise<ISource | undefined>) | undefined
    for (const provider of providers) {
      const sources = provider.sources.value
      const index = sources.findIndex(source => sourceId(source) === id.value)
      if (index >= 0) return { sources, index, readOnly: provider.readOnly, loadMore: provider.loadMore }
      const available = provider.lookup?.value
      if (available) lookup = available
    }
    return lookup ? { lookup } : undefined
  })
  watch([scope, id, recovery], async ([page, requested, found], _, onCleanup) => {
    if (!requested || page !== selection.scope) hide()
    if (!requested || (page === selection.scope && requested === selection.id && ownsLightbox() && store.lightbox.visible)) return
    if (page === selection.scope && ownsLightbox()) {
      const index = store.lightbox.sources.findIndex(source => sourceId(source) === requested)
      if (index >= 0) { show(store.lightbox.sources, index, store.lightbox.readOnly, store.lightbox.onLoadMore); return }
    }
    if (found?.sources) { show(found.sources, found.index, found.readOnly, found.loadMore); return }
    if (!found?.lookup) return
    let active = true
    onCleanup(() => { active = false })
    try {
      const source = await found.lookup(requested)
      if (!active || id.value !== requested || scope.value !== page) return
      if (source) show([source], 0)
      else {
        void router.replace(mediaPreviewLocation(route))
        showActionError(GqlError.fromCode('file_not_found'))
      }
    } catch (error) {
      if (active) showActionError(error)
    }
  }, { flush: 'post', immediate: true })
}
