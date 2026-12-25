<script setup lang="ts">
/**
 * 页脚反馈入口：折叠状态下只占一行。展开后先列出「将带入哪些信息」，
 * 用户确认后再打开 GitHub 新建 Issue 页；取消就是折叠，不产生任何内容。
 *
 * 诊断信息只来自 props 与构建期常量，不发网络请求；仓库地址无效时显示降级态，
 * 仍给出可复制的诊断文本，不让入口静默消失。
 */
import { computed, ref } from 'vue';
import { APP_VERSION } from './app-version';
import { feedbackRepoUrl } from './config';
import { buildFeedbackBody, buildFeedbackTitle, buildIssueUrl, diagnosticRows } from './issue';

const props = defineProps<{
  readonly snapshotId: string | null;
  readonly page: string;
  readonly errorCode: string | null;
}>();

const diagnostics = computed(() => ({
  version: APP_VERSION,
  snapshotId: props.snapshotId,
  page: props.page,
  errorCode: props.errorCode,
}));
const rows = computed(() => diagnosticRows(diagnostics.value));
const body = computed(() => buildFeedbackBody(diagnostics.value));
const href = computed(() => {
  const repo = feedbackRepoUrl();
  return repo === null ? null : buildIssueUrl(repo, buildFeedbackTitle(diagnostics.value), body.value);
});

if (href.value === null) {
  console.error('[feedback] 反馈仓库地址无效：检查 VITE_FEEDBACK_REPO_URL 与 feedback/config.ts 的默认值。');
}

const copyState = ref<'idle' | 'copied' | 'failed'>('idle');
/** 复制结果同时落在按钮文案上：即使读屏软件漏播，点击处也能看到变化。 */
const copyLabel = computed(() => {
  if (copyState.value === 'copied') return '已复制';
  if (copyState.value === 'failed') return '再试一次';
  return '复制诊断信息';
});
const copyStatus = computed(() => {
  if (copyState.value === 'copied') return '已复制诊断信息，可粘贴到 Issue 正文。';
  if (copyState.value === 'failed') return '无法自动复制，请手动选择下面的文本。';
  return '';
});

async function copyDiagnostics(): Promise<void> {
  try {
    await navigator.clipboard.writeText(body.value);
    copyState.value = 'copied';
  } catch {
    copyState.value = 'failed';
  }
}
</script>

<template>
  <details class="feedback-link">
    <summary>反馈问题</summary>
    <div class="feedback-link__panel">
      <p class="feedback-link__notice">
        反馈会在 GitHub 上公开显示。下面这些信息会自动带入 Issue，请先确认；请不要在其中填写姓名、邮箱、账号或乘车记录内容。
      </p>
      <dl class="feedback-link__fields">
        <template v-for="row in rows" :key="row.label">
          <dt>{{ row.label }}</dt>
          <dd>{{ row.value }}</dd>
        </template>
      </dl>
      <p v-if="href" class="feedback-link__actions">
        <a :href="href" target="_blank" rel="noopener noreferrer">在 GitHub 新建 Issue</a>
        <button type="button" class="small" @click="copyDiagnostics">{{ copyLabel }}</button>
      </p>
      <p v-else class="feedback-link__actions feedback-link__unavailable" role="alert">
        <span>反馈入口暂不可用（反馈仓库地址未配置或格式不正确）。仍可复制下面的诊断信息，到项目仓库手动新建 Issue。</span>
        <button type="button" class="small" @click="copyDiagnostics">{{ copyLabel }}</button>
      </p>
      <p v-if="copyStatus" role="status" aria-live="polite">{{ copyStatus }}</p>
      <textarea
        v-if="copyState === 'failed'"
        class="feedback-link__text"
        readonly
        rows="8"
        aria-label="诊断信息文本"
        :value="body"
      />
    </div>
  </details>
</template>
