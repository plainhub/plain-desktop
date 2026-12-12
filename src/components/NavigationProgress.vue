<template>
  <Teleport v-if="pending" :to="target()">
    <div class="page-loading">
      <v-circular-progress indeterminate />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { onUnmounted, shallowRef } from 'vue'
import { isNavigationFailure, NavigationFailureType, useRouter, type RouteLocationNormalized } from 'vue-router'

const router = useRouter()
const pending = shallowRef<RouteLocationNormalized>()

function target() {
  return document.querySelector('.page-content') ?? document.body
}

const removeStart = router.beforeEach((to, from) => {
  pending.value = from.matched.length && to.path !== from.path ? to : undefined
})
const removeEnd = router.afterEach((to, _, failure) => {
  if (pending.value === to || isNavigationFailure(failure, NavigationFailureType.duplicated)) pending.value = undefined
})
const removeError = router.onError((error, to) => {
  if (pending.value === to) pending.value = undefined
  console.error(error)
})

onUnmounted(() => {
  removeStart()
  removeEnd()
  removeError()
})
</script>
