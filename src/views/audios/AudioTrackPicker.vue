<template>
  <v-text-field ref="input" v-model="search" variant="filled" type="search" :placeholder="$t('search')">
    <template #leading-icon><i-material-symbols:search-rounded /></template>
  </v-text-field>
  <div :key="query" class="results" :aria-busy="loading">
    <ul v-if="tracks?.items.length">
      <AudioCollectionItem
        v-for="track in tracks.items" :key="track.id" :path="track.path" :name="track.title" :subtitle="track.artist"
        :value="formatDurationMs(track.durationMs)" :active="selected.has(track.id)" :disabled="saving || existing.has(track.id)"
        @open="emit('toggle', track.id)">
        <template #end>
          <i-material-symbols:check-rounded v-if="existing.has(track.id)" class="existing" />
          <v-checkbox v-else :label="track.title" :checked="selected.has(track.id)" @click.stop="emit('toggle', track.id)" />
        </template>
      </AudioCollectionItem>
    </ul>
    <div v-if="loading" class="scroll-sentinel"><v-circular-progress indeterminate class="sm" /></div>
    <p v-else-if="error">{{ $t(error) }}</p>
    <p v-else-if="!tracks?.items.length">{{ $t(query ? 'search_no_results' : 'no_data') }}</p>
    <div v-else-if="tracks.items.length < tracks.total" ref="sentinel" class="scroll-sentinel" />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useMediaScroll } from '@/hooks/media-scroll'
import { gqlFetchOp } from '@/lib/api/gql-client'
import type { GqlResultType } from '@/lib/api/graphql/operations'
import { audiosGQL } from '@/lib/api/query'
import { formatDurationMs } from '@/lib/format'
import { buildTextFilter } from '@/lib/search'
import AudioCollectionItem from './AudioCollectionItem.vue'
import { audioData, useAudioRequest } from './hooks/audio-library'

defineProps<{ existing: Set<string>; selected: Set<string>; saving: boolean }>()
const emit = defineEmits<{ toggle: [id: string] }>()
const input = ref<{ focus: () => void }>()
onMounted(() => input.value?.focus())
const search = ref('')
const query = computed(() => buildTextFilter(search.value.trim()))
type Results = Required<GqlResultType<'audiosGQL'>>
const { result: tracks, loading, error, loadMore } = useAudioRequest<Results>(async (_, previous) => {
  const page = audioData(await gqlFetchOp('audiosGQL', audiosGQL, {
    query: query.value, offset: previous?.items.length ?? 0, limit: 50, sortBy: 'TITLE_ASC', skipCount: !!previous,
  }, { fresh: true }))
  const items = previous ? previous.items.concat(page.items) : page.items
  return { items, total: page.items.length ? previous?.total ?? page.total! : items.length }
}, query)
const sentinel = useMediaScroll(() => {
  if (!loading.value && tracks.value && tracks.value.items.length < tracks.value.total) void loadMore()
})
</script>

<style scoped>
.results { height: clamp(64px, 90vh - 232px, 384px); margin-top: 8px; overflow-y: auto; }
.existing { width: 40px; }
ul { margin: 0; padding: 0; }
p { text-align: center; }
</style>
