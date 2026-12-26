<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button :aria-label="$t('close')" v-tooltip="$t('close')" class="btn-icon" @click.prevent="store.quick = ''">
        <i-material-symbols:arrow-back-rounded />
      </button>
      <div class="title">
        {{ $t('header_actions.clipboard') }}
        <span v-if="total" class="count-pill">{{ total.toLocaleString() }}</span>
      </div>
      <div class="actions">
        <button
          v-if="canClear"
          :id="clearAnchor"
          v-tooltip="$t('clear_list')"
          class="btn-icon"
          type="button"
          :aria-label="$t('clear_list')"
          aria-haspopup="dialog"
          :aria-expanded="confirming"
          :disabled="deleting"
          @click="confirming = !confirming"
        >
          <i-material-symbols:delete-forever-outline-rounded />
        </button>
        <DeleteConfirmPopup
          v-if="canClear && confirming"
          v-model="confirming"
          :anchor="clearAnchor"
          :confirm-text="$t('clipboard_confirm_clear', { name: app.deviceName || $t('unknown') })"
          @confirm="confirmClear"
        />
      </div>
    </div>

    <div class="quick-content-body">
      <template v-if="clipboardSync">
        <div class="clip-composer">
          <ClipboardComposer
            v-model="clipText"
            :error="clipTextError"
            :loading="setClipLoading"
            @send="sendToPhone"
          />
        </div>
      </template>
      <section v-if="items.length" class="quick-list">
        <clipboard-history :items="items" @delete="deleteItem" />
      </section>
      <NoDataPlaceholder
        v-else
        :loading="loading"
        :access="clipboardSync ? ['CLIPBOARD'] : []"
        :placeholder-key="clipboardSync ? listError : 'clipboard_disabled_on_device'"
        :show-settings-link="clipboardSync ? undefined : true"
        feature="CLIPBOARD"
      />
      <v-pagination
        v-if="total > limit"
        :page="page"
        :go="gotoPage"
        :total="total"
        :limit="limit"
        :page-size="limit"
        :on-change-page-size="onChangePageSize"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, useId, watch } from 'vue'
import DeleteConfirmPopup from '@/components/base/DeleteConfirmPopup.vue'
import NoDataPlaceholder from '@/components/NoDataPlaceholder.vue'
import ClipboardHistory from './ClipboardHistory.vue'
import ClipboardComposer from './ClipboardComposer.vue'
import { useMainStore } from '@/stores/main'
import { useClipboardData } from './clipboard'

const store = useMainStore()

const { app, items, listError, total, page, limit, loading, clipboardSync, load, open, gotoPage, onChangePageSize, deleteItem, clearHistory, canClear, deleting, clipText, clipTextError, setClipLoading, sendToPhone } = useClipboardData()

const clearAnchor = useId()
const confirming = ref(false)

watch(canClear, value => { if (!value) confirming.value = false })

function confirmClear() {
  if (!confirming.value) return
  confirming.value = false
  void clearHistory()
}

watch(() => store.quick === 'clipboard', (visible) => {
  if (visible) open()
  else confirming.value = false
})

watch(clipboardSync, (enabled) => {
  if (enabled && store.quick === 'clipboard') load()
})
</script>

<style lang="scss" scoped>
.clip-composer {
  margin: 16px 16px 8px;
}
</style>
