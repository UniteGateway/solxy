<script setup lang="ts">
defineProps<{ title: string }>()
</script>

<template>
  <section class="cfg-group">
    <header class="cfg-group-head">
      <span class="cfg-group-title">{{ title }}</span>
      <slot name="head" />
    </header>
    <div class="cfg-group-body">
      <slot />
    </div>
  </section>
</template>
