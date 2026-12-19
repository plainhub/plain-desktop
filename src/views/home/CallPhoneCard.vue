<template>
  <div class="card phone-card">
    <div class="card-content">
      <h2 class="card-title">{{ $t('call_phone') }}</h2>
      <ContactPickerDropdown
        v-model="showContactPicker"
        :contacts="filteredContacts"
        :loading="contactsLoading"
        :selected-name="selectedContactName"
        @select="selectContactNumber"
        @clear="clearSelectedContact"
      >
        <v-text-field
          v-model="callNumber"
          type="tel"
          :label="$t('phone_number')"
          @input="onNumberInput"
          @focus="onNumberFocus"
          @keyup.enter.prevent="onEnter"
        >
          <template #trailing-icon>
            <v-filled-button type="button" class="call-btn" :disabled="!canCall" @click.stop="callPhone">
              <i-material-symbols:call-outline-rounded aria-hidden="true" />
              {{ $t('call') }}
            </v-filled-button>
          </template>
        </v-text-field>
      </ContactPickerDropdown>
    </div>
  </div>
</template>

<script setup lang="ts">
import { usePhoneAction } from './home'
import ContactPickerDropdown from '@/components/ContactPickerDropdown.vue'

const {
  callNumber, canCall, callPhone,
  showContactPicker, selectedContactName, filteredContacts, contactsLoading,
  onNumberInput, onNumberFocus, selectContactNumber, clearSelectedContact,
} = usePhoneAction()

function onEnter(event: KeyboardEvent) {
  if (!event.isComposing) callPhone()
}
</script>

<style scoped lang="scss">
.phone-card {
  grid-column: span 2;
  min-height: 144px;

  .card-content {
    text-align: left;

    .card-title {
      font-size: 1rem;
      font-weight: 500;
      margin: 0 0 16px 0;
      text-transform: none;
      color: var(--md-sys-color-on-surface);
    }

    :deep(.field-container .field-input) {
      flex: 1;
      min-width: 0;
      padding-inline-end: 16px;
    }

    :deep(.field-container .trailing-icon) {
      position: static;
      flex-shrink: 0;
      margin-inline-end: 4px;
    }

    .call-btn {
      min-height: 48px;
      white-space: nowrap;
    }
  }
}
</style>
