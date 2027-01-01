<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = defineProps<{
  totalCount: number;
  pageCount: number;
  page: number;
  pageSize: number;
  busy?: boolean;
}>();
const emit = defineEmits<{
  'update:page': [page: number];
  'update:pageSize': [pageSize: number];
}>();
const jumpPage = ref('');
const jumpError = ref('');
watch(() => [props.page, props.pageCount], () => { jumpError.value = ''; });
const pages = computed<(number | string)[]>(() => {
  const last = props.pageCount;
  if (last <= 7) return Array.from({ length: last }, (_, index) => index + 1);
  if (props.page <= 4) return [1, 2, 3, 4, 5, '…', last];
  if (props.page >= last - 3) return [1, '…', last - 4, last - 3, last - 2, last - 1, last];
  return [1, '…', props.page - 1, props.page, props.page + 1, '…', last];
});
function changePageSize(event: Event): void {
  emit('update:pageSize', Number((event.target as HTMLSelectElement).value));
  jumpError.value = '';
}
function goToPage(page: number): void {
  jumpError.value = '';
  emit('update:page', page);
}
function submitJump(): void {
  if (props.busy) return;
  const value = jumpPage.value.trim();
  const target = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(target) || target < 1 || target > props.pageCount) {
    jumpError.value = `请输入 1 到 ${props.pageCount} 之间的页码`;
    return;
  }
  goToPage(target);
}
</script>

<template>
  <nav v-if="totalCount > 0" class="pagination" aria-label="记录分页">
    <span role="status">第 {{ page }} / {{ pageCount }} 页，共 {{ totalCount }} 条</span>
    <label>每页显示
      <select :value="pageSize" :disabled="busy" @change="changePageSize">
        <option v-for="size in [20, 50, 100]" :key="size" :value="size">{{ size }} 条</option>
      </select>
    </label>
    <template v-if="pageCount > 1">
      <button type="button" class="quiet" :disabled="busy || page === 1" @click="goToPage(page - 1)">上一页</button>
      <template v-for="(item, index) in pages" :key="index">
        <button v-if="typeof item === 'number'" type="button" class="quiet" :aria-current="item === page ? 'page' : undefined"
          :aria-label="`第 ${item} 页`" :disabled="busy" @click="goToPage(item)">{{ item }}</button>
        <span v-else aria-hidden="true">{{ item }}</span>
      </template>
      <button type="button" class="quiet" :disabled="busy || page === pageCount" @click="goToPage(page + 1)">下一页</button>
      <form novalidate @submit.prevent="submitJump">
        <label>跳至页码<input v-model="jumpPage" type="text" inputmode="numeric" :disabled="busy" :aria-invalid="jumpError ? 'true' : undefined" /></label>
        <button type="submit" class="quiet" :disabled="busy">跳转</button>
        <p v-if="jumpError" role="alert">{{ jumpError }}</p>
      </form>
    </template>
  </nav>
</template>

<style scoped>
.pagination, form, label { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.pagination { min-width: 0; }
label { font-size: .88rem; font-weight: 550; }
button, select, input { min-height: 44px; padding: .3rem .65rem; }
input { width: 5rem; min-width: 0; }
button[aria-current="page"] { color: var(--brand); background: var(--brand-soft); font-weight: 700; }
[role="alert"] { flex-basis: 100%; margin: 0; color: var(--danger); font-size: .86rem; }
</style>
