<script setup lang="ts">
import { RouterLink } from 'vue-router'
defineProps<{ title?: string }>()
</script>

<template>
  <header class="sb-header">
    <RouterLink to="/" class="sb-brand" aria-label="SOLBID Solar Designer — dashboard">
      <img src="/brand/solbid-logo.png" alt="SOLBID" width="820" height="221" />
      <span>Solar Designer</span>
    </RouterLink>
    <nav class="sb-nav" aria-label="Main">
      <RouterLink to="/" exact-active-class="active">Dashboard</RouterLink>
      <RouterLink to="/customers" active-class="active">Customers</RouterLink>
      <RouterLink to="/equipment" active-class="active">Equipment</RouterLink>
      <RouterLink to="/designer" active-class="active">Designer</RouterLink>
    </nav>
    <RouterLink to="/projects/new" class="sb-btn sb-btn-primary sb-new">+ New project</RouterLink>
  </header>
</template>
