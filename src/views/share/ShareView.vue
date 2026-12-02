<template>
  <LayoutPanel v-slot="{ compact }" as="main" class="share-page main-files">
    <div class="top-app-bar">
      <div class="title">
        <v-icon-button v-if="currentPath" v-tooltip="$t('back')" @click="goUp">
          <i-material-symbols:arrow-back-rounded />
        </v-icon-button>
        <span v-if="info?.readOnly" class="share-meta subtle">{{ $t('share_read_only') }}</span>
        <time v-if="info?.expiresAt" class="share-meta subtle" :datetime="info.expiresAt">
          {{ $t('share_expires_on', { date: formatDateTime(new Date(info.expiresAt).toISOString()) }) }}
        </time>
        <VBreadcrumb :items="[{ path: '', name: shareTitle }, ...breadcrumbs]" :label="$t('current_path')" @navigate="navigateTo" />
      </div>
    </div>

    <div class="scroller-wrapper">
      <div v-if="state === 'loading'" class="share-center">
        <v-circular-progress indeterminate :size="28" />
      </div>

      <div v-else-if="state === 'error'" class="share-center">
        <h3>{{ errorTitle }}</h3>
        <p class="subtle">{{ errorTip }}</p>
        <v-outlined-button v-if="errorCode !== 'invalid_link'" @click="load(currentPath)">
          <i-material-symbols:refresh-rounded /> {{ $t('retry') }}
        </v-outlined-button>
      </div>

      <div v-else-if="entries.length === 0" class="share-center">
        <h3>{{ $t('share_empty') }}</h3>
        <p class="subtle">{{ $t('share_empty_tip') }}</p>
      </div>

      <div v-else class="scroller main-list">
        <div>
          <FileItemLayout
            v-for="(entry, index) in entries"
            :key="entry.relativePath"
            :item="{ path: entry.relativePath, name: entry.name, isDir: entry.isDir }"
            :index="index"
            :is-phone="compact"
            :show-selection="false"
            @click="onItemClick(entry)"
          >
            <template #image>
              <div class="image">
                <FileThumb
                  :is-dir="entry.isDir"
                  :thumb-url="entry.hasThumb ? thumbSrc(entry) : ''"
                  :extension="entryExt(entry)"
                  :thumb-error="thumbErrorIds.includes(entry.relativePath)"
                  :ext-error="extErrorIds.includes(entryExt(entry))"
                  :on-thumb-error="() => onThumbError(entry.relativePath)"
                  :on-ext-error="() => onExtError(entryExt(entry))"
                />
              </div>
            </template>
            <template #subtitle><span>{{ entry.isDir ? $t('folder') : formatFileSize(entry.size) }}</span></template>
            <template #actions>
              <div class="actions">
                <DownloadButton small @download="downloadEntry(entry)" />
              </div>
            </template>
          </FileItemLayout>
        </div>
      </div>
    </div>

    <audio ref="audioElement" :src="player.src.value || undefined" />
    <lightbox />
  </LayoutPanel>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import VBreadcrumb from '@/components/base/VBreadcrumb.vue'
import { useRoute } from 'vue-router'
import { formatFileSize, formatDateTime } from '@/lib/format'
import { useShareData } from './hooks/useShareData'
import { useShareNavigation } from './hooks/useShareNavigation'
import { useShareActions } from './hooks/useShareActions'

const route = useRoute()

const sharedId = computed(() => String(route.params.sharedId || ''))
const sharedToken = computed(() => route.hash.replace(/^#/, ''))

const { state, errorCode, info, entries, shareTitle, errorTitle, errorTip, load } = useShareData(sharedId, sharedToken)
const { currentPath, breadcrumbs, navigateTo, goUp } = useShareNavigation(load)
const { player, thumbErrorIds, extErrorIds, entryExt, thumbSrc, onThumbError, onExtError, downloadEntry, onItemClick } =
  useShareActions(sharedId, info, entries, navigateTo)

const audioElement = player.element
onMounted(() => load(currentPath.value))
watch(() => [sharedId.value, sharedToken.value], () => { player.reset(); void load(currentPath.value) })
</script>

<style lang="scss" scoped>
.share-page {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--md-sys-color-surface);
}

.top-app-bar {
  flex-shrink: 0;
  padding-block: 8px;

  .title {
    flex-wrap: wrap;
  }
  .breadcrumb {
    flex: 1 1 96px;
  }
}

.share-meta {
  font-size: 0.875rem;
  font-weight: 400;
}

.share-center {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  text-align: center;
  padding: 40px 16px;
  h3 {
    margin: 0;
    font-size: 1.1rem;
    font-weight: 500;
  }

  p {
    font-size: 0.9rem;
    max-width: 420px;
  }
}
</style>
