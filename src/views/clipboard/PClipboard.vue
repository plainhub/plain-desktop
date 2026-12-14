<template>
  <div class="quick-content-main">
    <div class="top-app-bar">
      <button v-tooltip="$t('close')" class="btn-icon" @click.prevent="store.quick = ''">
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
          <v-text-field
            v-model="clipText"
            :placeholder="$t('send_to_phone_clipboard')"
            class="composer-input"
            :error="clipTextError"
            :error-text="$t('valid.required')"
            @keyup.enter="sendToPhone"
          >
            <template #trailing-icon>
              <v-icon-button v-tooltip="$t('paste')" @click.prevent="pasteClipboardText">
                <i-material-symbols:content-paste-rounded />
              </v-icon-button>
            </template>
          </v-text-field>
          <v-filled-button class="send-btn" :loading="setClipLoading" @click.prevent="sendToPhone">
            {{ $t('send') }}
          </v-filled-button>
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
import { useMainStore } from '@/stores/main'
import { useClipboardData } from './clipboard'

const store = useMainStore()

const { app, items, listError, total, page, limit, loading, clipboardSync, load, open, gotoPage, onChangePageSize, deleteItem, clearHistory, canClear, deleting, clipText, clipTextError, setClipLoading, pasteClipboardText, sendToPhone } = useClipboardData()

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
  display: flex;
  gap: 8px;
  align-items: flex-start;
  margin: 16px 16px 8px;

  .composer-input {
    flex: 1;
    min-width: 0;
  }

  .send-btn {
    flex: none;
    margin-top: 8px;
    min-width: 80px;
    padding-inline: 24px;
    white-space: nowrap;

    :deep(.v-circular-progress) {
      position: absolute;
      inset-inline-start: 4px;
      --size: 16px;
    }
  }
}

</style>
