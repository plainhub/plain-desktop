<template>
  <div class="header-search" :class="{ 'mobile-search': mobileSearch, expanded: mobileSearch && expanded }">
    <v-icon-button v-if="mobileSearch && !expanded" :aria-label="$t('search')" @click="focus">
      <i-material-symbols:search-rounded />
    </v-icon-button>
    <v-icon-button v-if="mobileSearch && expanded" :aria-label="$t('back')" @click="close">
      <i-material-symbols:arrow-back-rounded />
    </v-icon-button>
    <TokenSearchField
      v-if="!mobileSearch || expanded"
      ref="inputRef"
      :key="String(globalSearch)"
      :text="globalSearch ? globalText : text"
      :tokens="globalSearch ? [] : uiTokens"
      enter-submits
      :placeholder="resolvedPlaceholder"
      :key-options="globalSearch || globalOnly ? [] : keyOptions"
      :value-options="globalSearch || globalOnly ? {} : valueOptions"
      @update:text="globalSearch ? globalText = $event : onFreeTextChange($event)"
      @update:tokens="!globalSearch && onUiTokensChange($event)"
      @enter="submit"
      @history:select="submitHistory"
      @history:delete="deleteHistoryItem"
      @history:clear="clearHistoryForPage"
    >
      <slot v-if="globalSearch || (enableGlobalSearch && (globalOnly || !hasPageFilters))" />
    </TokenSearchField>
  </div>
</template>

<script setup lang="ts">
import type { IBucket, IFeed, IFilter, IFileFilter, ITag, IType } from '@/lib/interfaces'
import TokenSearchField from '@/components/TokenSearchField.vue'
import { useHeaderSearch } from '@/hooks/header-search'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { getIsPhone } from '@/hooks/device'
import { isEditableTarget } from '@/lib/dom'

type Kind = 'global' | 'media' | 'files'

const props = withDefaults(
  defineProps<{
    kind?: Kind
    globalSearch?: boolean
    globalKeyword?: string
    globalOnly?: boolean
    enableGlobalSearch?: boolean
    enableSlashFocus?: boolean
    targetPath?: string
    syncRouteQ?: boolean
    filter?: IFilter
    getUrl?: (q: string) => string
    tags?: ITag[]
    buckets?: IBucket[]
    types?: IType[]
    showTrash?: boolean
    fileFilter?: IFileFilter
    getFileUrl?: (q: string) => string
    navigateToDir?: (dir: string) => void
  }>(),
  {
    kind: 'global',
    globalKeyword: '',
    enableSlashFocus: true,
    targetPath: '',
    syncRouteQ: true,
    filter: undefined,
    getUrl: undefined,
    tags: () => [],
    buckets: () => [],
    types: () => [],
    showTrash: false,
    fileFilter: undefined,
    getFileUrl: undefined,
    navigateToDir: () => {},
  },
)
const globalText = ref('')
const emit = defineEmits<{ 'global-search': [text: string] }>()

const {
  text, uiTokens, resolvedPlaceholder, keyOptions, valueOptions, hasPageFilters,
  onFreeTextChange, onUiTokensChange, submitFromHeader, applyHistoryQ, deleteHistoryItem, clearHistoryForPage,
} = useHeaderSearch(props)

const inputRef = ref<InstanceType<typeof TokenSearchField> | null>(null)
const mobileSearch = computed(() => !__IS_TAURI__ && getIsPhone().value)
const expanded = ref(false)

function focus() {
  if (mobileSearch.value) expanded.value = true
  void nextTick(() => inputRef.value?.focus())
}

function close() {
  expanded.value = false
}

function onGlobalKeydown(event: KeyboardEvent) {
  if (!props.enableSlashFocus || event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return
  if (isEditableTarget(event.target)) return
  event.preventDefault()
  focus()
}

onMounted(() => window.addEventListener('keydown', onGlobalKeydown))
onUnmounted(() => window.removeEventListener('keydown', onGlobalKeydown))

function submitHistory(q: string) {
  applyHistoryQ(q)
  close()
}

function submit() {
  if (props.globalSearch) {
    emit('global-search', globalText.value)
  } else if (props.enableGlobalSearch && (props.globalOnly || (!hasPageFilters.value && text.value.trim()))) {
    globalText.value = text.value
    emit('global-search', globalText.value)
  } else if (!props.globalOnly) {
    submitFromHeader()
  }
  close()
}

watch(() => props.globalKeyword, (keyword) => { globalText.value = keyword }, { immediate: true })
watch(() => props.globalSearch, (active) => {
  if (active && !mobileSearch.value) focus()
}, { immediate: true })

watch(mobileSearch, close)

defineExpose({ focus })
</script>

<style lang="scss" scoped>
.header-search {
  min-width: min(520px, 46vw);

  &.mobile-search {
    min-width: 0;
    display: flex;
    align-items: center;
  }

  &.expanded {
    flex: 1;
    gap: 8px;

    .token-field {
      flex: 1;
      min-width: 0;
    }
  }
}
</style>
