<script setup lang="ts">
const remote = import.meta.env.VITE_TRANSIT_REMOTE === '1';
</script>

<template>
  <p v-if="remote" class="vehicle-query-notice">查车会将乘车日期、查询词和必要的车辆编号经 Cloudflare 发往东京服务。无需登录，也可直接手填。</p>
</template>

<style scoped>
.vehicle-query-notice { margin: 0 0 .75rem; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
</style>
