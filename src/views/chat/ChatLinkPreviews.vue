<template>
  <template v-for="(part, index) in parts" :key="index">
    <br v-if="part.text === '\n'" />
    <a v-else-if="part.href" :href="part.href" :target="part.email ? undefined : '_blank'">{{ part.text }}</a>
    <template v-else>{{ part.text }}</template>
    <v-dropdown
      v-if="part.href && /^https?:\/\//i.test(part.href)"
      class="preview-trigger"
      borderless
      :model-value="active === index"
      @update:model-value="toggle(index, $event)"
    >
      <template #trigger>
        <v-icon-button type="button" :aria-label="$t('preview')" :aria-expanded="active === index">
          <i-lucide:eye />
        </v-icon-button>
      </template>
      <div class="link-preview-item" @click.stop>
        <div class="preview-header">
          <img v-if="src && !large" :src="src" class="preview-small-icon" alt="" @error="failed = src" />
          <i-lucide:globe v-else />
          <span>{{ preview?.domain || url.split('/')[2] }}</span>
          <v-dropdown v-model="more" nested borderless>
            <template #trigger>
              <v-icon-button type="button" :aria-label="$t('actions')" :aria-expanded="more" :loading="savingUrls.has(url)">
                <i-material-symbols:more-horiz />
              </v-icon-button>
            </template>
            <button type="button" class="dropdown-item" @click.stop="addBookmark(url)">{{ $t('add_to_bookmarks') }}</button>
          </v-dropdown>
          <v-icon-button type="button" :aria-label="$t('close_preview')" @click="active = -1"><i-lucide:x /></v-icon-button>
        </div>
        <button type="button" class="preview-content" @click="openUrl(url)">
          <img v-if="src && large" :src="src" class="preview-image" alt="" @error="failed = src" />
          <strong>{{ preview?.title || url }}</strong>
          <span v-if="preview?.description">{{ preview.description }}</span>
        </button>
      </div>
    </v-dropdown>
  </template>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { showActionError } from '@/hooks/show-action-error'
import { getChatFileId, getFileUrl } from '@/lib/api/file'
import { addBookmarksGQL, initMutation } from '@/lib/api/mutation'
import { openUrl } from '@/lib/browser'
import { splitLinks } from '@/lib/strutil'
import type { IChatItem } from '@/lib/interfaces'
import { useTempStore } from '@/stores/temp'

type Message = Extract<IChatItem['content'], { __typename: 'ChatMessageContent' }>
const props = defineProps<{ text: string; previews: Message['linkPreviews'] }>()
const parts = computed(() => splitLinks(props.text))
const active = ref(-1)
const more = ref(false)
const failed = ref('')
const url = computed(() => parts.value[active.value]?.href ?? '')
const preview = computed(() => props.previews.find(item => item.url === url.value))
const large = computed(() => preview.value && preview.value.imageWidth >= 200 && preview.value.imageHeight >= 200)
const tempStore = useTempStore()
const src = computed(() => {
  const image = preview.value?.image
  if (!image?.startsWith('fid:') || image.length <= 4) return ''
  const id = getChatFileId(tempStore.urlTokenKey, image)
  const path = id ? getFileUrl(id) : ''
  return path === failed.value ? '' : path
})
const savingUrls = reactive(new Set<string>())
const { mutate: saveBookmark } = initMutation({ document: addBookmarksGQL }, showActionError)

function toggle(index: number, open: boolean) {
  if (open || active.value === index) active.value = open ? index : -1
}

watch(parts, () => { active.value = -1 })
watch(active, (index, _, cleanup) => {
  more.value = false
  if (index < 0) return
  const escape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') active.value = -1
  }
  window.addEventListener('keydown', escape)
  cleanup(() => window.removeEventListener('keydown', escape))
})

async function addBookmark(url: string) {
  if (savingUrls.has(url)) return
  more.value = false
  savingUrls.add(url)
  try {
    await saveBookmark({ urls: [url], groupId: null })
  } finally {
    savingUrls.delete(url)
  }
}
</script>

<style scoped lang="scss">
:global(.chat-content pre:has(.preview-trigger)) {
  text-wrap: pretty;
}
.preview-trigger {
  vertical-align: middle;
  margin-left: 4px;
  .btn-icon {
    width: 32px;
    height: 32px;
    color: var(--md-sys-color-primary);
    &[aria-expanded='true'] { background: var(--md-sys-color-primary-container); }
    svg { width: 16px; height: 16px; }
  }
}
:global(.v-dropdown-portal:has(> .link-preview-item)) {
  padding: 0;
  border-radius: 16px;
  background: var(--md-sys-color-surface-container-lowest);
  box-shadow: 0 8px 32px #22244324, 0 0 8px #1719480a;
}
.link-preview-item {
  width: min(352px, 100vw - 32px);
  padding: 16px;
  box-sizing: border-box;
  color: var(--md-sys-color-on-surface);
}
.preview-header {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  color: var(--md-sys-color-on-surface-variant);
  font-size: .875rem;
  > span { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  > svg, img { width: 16px; height: 16px; }
  .btn-icon { width: 32px; height: 32px; }
}
.preview-content {
  display: block;
  width: 100%;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
  overflow-wrap: anywhere;
  img { width: 100%; height: 88px; object-fit: cover; border-radius: 12px; margin-bottom: 16px; }
  strong, span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
  strong { font-size: 1rem; font-weight: 600; line-height: 1.4; }
  span { margin-top: 4px; font-size: .875rem; line-height: 1.45; color: var(--md-sys-color-on-surface-variant); }
}
</style>
