<script setup lang="ts">
import { computed, ref } from 'vue';
import type { InputOverview } from '../input';

const props = defineProps<{
  loading: boolean;
  overview: InputOverview | null;
  /** retryable 仅作为诊断数据由加载器透传，不驱动渲染；重试按钮可见性只由 code 判断（见模板），勿据此改变其他不可重试码的行为。 */
  error: { readonly code: string; readonly message: string; readonly retryable: boolean } | null;
  /** 仅在局部复核期间说明数据范围。 */
  notice?: string | null;
}>();
const emit = defineEmits<{ reload: [] }>();
const isEmpty = computed(() => Boolean(props.overview && props.overview.stationCount === 0));
const visible = computed(() => props.loading || Boolean(props.error) || isEmpty.value || Boolean(props.notice));

const alertEl = ref<HTMLElement>();
const loadedEl = ref<HTMLElement>();

function focusFeedback(kind: 'error' | 'loaded'): boolean {
  const target = kind === 'error' ? alertEl.value : loadedEl.value;
  if (!target) return false;
  target.focus();
  return true;
}

defineExpose({ focusFeedback });
</script>

<template>
  <!-- 加载或失败时显示状态卡，就绪后仅在数据包为空或有提示时显示状态条。 -->
  <section v-if="visible" class="data-panel" :class="loading ? 'is-loading' : error ? 'is-error' : overview ? 'is-ready' : ''"
    aria-label="应用数据状态" :aria-busy="loading">
    <p v-if="loading" class="loading" role="status">
      <span class="spinner" aria-hidden="true"></span>正在读取数据…
    </p>
    <div v-else-if="error" ref="alertEl" tabindex="-1" class="feedback error" role="alert">
      <div class="error__body">
        <h2>暂时无法读取数据</h2>
        <p>{{ error.message }}</p>
        <p class="diagnostic">诊断代码：{{ error.code }}</p>
      </div>
      <button v-if="error.code !== 'E_CRYPTO_UNAVAILABLE'" type="button" class="primary" @click="emit('reload')">重新加载</button>
    </div>
    <div v-else-if="overview" ref="loadedEl" tabindex="-1" class="loaded" aria-label="数据已就绪">
      <p v-if="isEmpty" class="empty">当前数据包为空，请重新加载。</p>
      <p v-if="notice" class="note envelope-notice" role="status" aria-live="polite">{{ notice }}</p>
      <button v-if="isEmpty" type="button" class="quiet" @click="emit('reload')">重新校验数据</button>
    </div>
  </section>
</template>
