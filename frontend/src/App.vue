<script setup lang="ts">
import { RouterView } from 'vue-router'
import BaseToast from '@/components/BaseToast.vue'
import { useSeoHead } from '@/composables/useSeoHead'

useSeoHead()
</script>

<template>
  <RouterView />
  <BaseToast />
</template>
