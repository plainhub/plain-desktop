<template>
  <article class="transfer-task">
    <slot />
  </article>
</template>

<script setup lang="ts">
// Shared card shell for downloads, uploads and file operations in the file tasks panel.
</script>

<style scoped lang="scss">
.transfer-upload {
  --transfer-color: #24685e;
  .dark & { --transfer-color: #87d7c7; }
}

.transfer-task {
  --track: color-mix(in srgb, var(--transfer-color) 16%, var(--md-sys-color-surface-container-lowest));
  &:not(.transfer-upload) { --transfer-color: var(--md-sys-color-primary); }
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  margin: 0 16px 8px;
  padding: 16px;
  border-radius: 16px;
  background: var(--md-sys-color-surface-container-low);
  color: var(--md-sys-color-on-surface-variant);
  font-size: 0.8125rem;
  font-variant-numeric: tabular-nums;

  :deep(.line), :deep(.heading) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    svg { flex: none; width: 20px; height: 20px; }
  }
  :deep(.heading) {
    flex: 1;
    color: var(--md-sys-color-on-surface);
    font-size: 1rem;
    font-weight: 600;
    .title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  }
  :deep(.line) { justify-content: space-between; }
  :deep(.subtitle) {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  :deep(.error) { color: var(--md-sys-color-error); }
}
</style>
