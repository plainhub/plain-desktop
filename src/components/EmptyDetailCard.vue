<template>
  <div class="card empty-detail">
    <div class="empty-icon" aria-hidden="true"><slot name="icon" /></div>
    <slot />
  </div>
</template>

<style scoped lang="scss">
.empty-detail {
  align-items: center;
  justify-content: safe center;
  text-align: center;
  overflow: auto;
  gap: 16px;

  .empty-icon {
    display: grid;
    place-items: center;
    width: 80px;
    height: 80px;
    flex-shrink: 0;
    border-radius: 24px;
    background: var(--md-sys-color-surface-container);
    color: var(--md-sys-color-primary);
    font-size: 2rem;
  }
}
</style>
