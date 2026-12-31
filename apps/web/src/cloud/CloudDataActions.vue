<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { PLAINTEXT_WARNING, type ImportPreview } from '../../../../packages/application/backup.mjs';
import type { ApiClient } from './api-client';

type Challenge = Awaited<ReturnType<ApiClient['requestDeleteAll']>>;
const props = defineProps<{
  existingCount: number;
  busy: boolean;
  today: string;
  importPreview: ImportPreview | null;
  deleteChallenge: Challenge | null;
  message: string;
  errorMessage: string;
}>();
const emit = defineEmits<{
  export: [];
  'inspect-import': [text: string];
  'send-import-code': [];
  'confirm-import': [code: string];
  'cancel-import': [];
  'request-delete-all': [];
  'confirm-delete-all': [payload: { requestId: string; confirmText: string; code: string }];
  'cancel-delete-all': [];
}>();

const reading = ref(false);
const readError = ref('');
const locked = computed(() => props.busy || reading.value);
const requested = ref(false);
const importCode = ref('');
const replace = ref(false);
const confirmText = ref('');
const deleteCode = ref('');
const fileInput = ref<HTMLInputElement>();
const sendButton = ref<HTMLButtonElement>();
const deleteButton = ref<HTMLButtonElement>();
const textInput = ref<HTMLInputElement>();

watch(() => props.importPreview, preview => {
  requested.value = replace.value = false;
  importCode.value = '';
  (preview ? sendButton : fileInput).value?.focus();
}, { flush: 'post' });
watch(() => props.deleteChallenge, challenge => {
  confirmText.value = deleteCode.value = '';
  (challenge ? textInput : deleteButton).value?.focus();
}, { flush: 'post' });

async function inspect(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file || locked.value) return;
  input.value = '';
  reading.value = true;
  readError.value = '';
  try {
    const text = await file.text();
    if (!text.trim()) readError.value = '备份文件为空，请重新选择。';
    else emit('inspect-import', text);
  } catch {
    readError.value = '无法读取备份文件，请重新选择。';
  } finally {
    reading.value = false;
  }
}

function sendCode() {
  importCode.value = '';
  replace.value = false;
  requested.value = true;
  emit('send-import-code');
}

const canImport = computed(() => !locked.value && props.importPreview && requested.value
  && replace.value && /^\d{6}$/.test(importCode.value));
const canDelete = computed(() => !locked.value && confirmText.value.length === 8
  && confirmText.value === props.deleteChallenge?.confirmText && /^\d{6}$/.test(deleteCode.value));

function confirmDelete() {
  if (canDelete.value && props.deleteChallenge) emit('confirm-delete-all', {
    requestId: props.deleteChallenge.requestId, confirmText: confirmText.value, code: deleteCode.value,
  });
}
</script>

<template>
  <section aria-label="云端数据管理">
    <p role="status" aria-live="polite">{{ reading ? '正在读取备份…' : busy ? '正在处理…' : message }}</p>
    <p role="alert">{{ readError || errorMessage }}</p>

    <article>
      <h3>导出云端备份</h3>
      <p>{{ today }} · 云端现有 {{ existingCount }} 条记录</p>
      <p class="warning">{{ PLAINTEXT_WARNING }}</p>
      <button type="button" class="primary" :disabled="locked" @click="emit('export')">导出云端 backup-package.v1</button>
    </article>

    <article>
      <h3>两因子导入备份（整份替换云端记录）</h3>
      <div class="info">
        <strong>建议先导出备份</strong>
        <button type="button" :disabled="locked" @click="emit('export')">先导出云端备份</button>
      </div>
      <label v-if="!importPreview">选择 JSON 备份文件进行预览校验
        <input ref="fileInput" type="file" accept=".json,application/json"
          :disabled="locked || !!deleteChallenge" @change="inspect" />
      </label>
      <form v-else @submit.prevent="canImport && emit('confirm-import', importCode)">
        <p>云端现有 {{ importPreview.existingRecords }} 条，将导入 {{ importPreview.incomingRecords }} 条。</p>
        <p class="warning">{{ importPreview.warning }}</p>
        <button ref="sendButton" type="button" :disabled="locked" @click="sendCode">发送 6 位导入确认码</button>
        <template v-if="requested">
          <label>6 位导入确认码
            <input v-model="importCode" inputmode="numeric" autocomplete="one-time-code"
              maxlength="6" pattern="[0-9]{6}" required :disabled="locked" />
          </label>
          <label class="choice">
            <input v-model="replace" type="checkbox" required :disabled="locked" />
            我确认整份替换云端现有记录
          </label>
          <button type="submit" class="danger" :disabled="!canImport">确认替换并导入</button>
        </template>
        <button type="button" :disabled="locked" @click="emit('cancel-import')">取消导入</button>
      </form>
    </article>

    <article>
      <h3>两步彻底删除全部云端记录（保留账号）</h3>
      <p v-if="deleteChallenge" class="warning">确认后立即彻底删除，无法恢复。全部设备将退出登录，账号保留。</p>
      <button v-if="!deleteChallenge" ref="deleteButton" type="button" class="danger"
        :disabled="locked || !!importPreview" @click="readError = ''; emit('request-delete-all')">
        发起彻底删除全部云端记录
      </button>
      <form v-else @submit.prevent="confirmDelete">
        <p>将删除 {{ deleteChallenge.recordCount }} 条记录。验证码已发至绑定邮箱。</p>
        <p class="info">8 位随机确认串 <strong>{{ deleteChallenge.confirmText }}</strong>
          <br />有效期至 {{ new Date(deleteChallenge.expiresAt).toLocaleString('zh-CN') }}</p>
        <label>输入上方 8 位确认串
          <input ref="textInput" v-model="confirmText" autocomplete="off" maxlength="8" required :disabled="locked" />
        </label>
        <p v-if="confirmText.length === 8 && confirmText !== deleteChallenge.confirmText" role="alert">确认串不一致，请核对。</p>
        <label>6 位邮箱验证码
          <input v-model="deleteCode" inputmode="numeric" autocomplete="one-time-code"
            maxlength="6" pattern="[0-9]{6}" required :disabled="locked" />
        </label>
        <button type="submit" class="danger" :disabled="!canDelete">永久删除全部云端记录</button>
        <button type="button" :disabled="locked" @click="emit('cancel-delete-all')">取消删除</button>
      </form>
    </article>
  </section>
</template>

<style scoped>
section, article, form, label { display: grid; gap: .75rem; min-width: 0; }
article { padding: 1.15rem 1.25rem; border: 1px solid var(--line); border-radius: var(--radius-2); background: var(--surface-2); }
h3, p { margin: 0; }
p:empty { margin-block: -.375rem; }
.info, .warning { background: var(--info-soft); border: 1px solid var(--info-border); color: var(--info-ink); padding: .7rem .9rem; border-radius: var(--radius-1); font-size: .86rem; }
.info button { display: block; margin-top: .5rem; }
.warning { background: var(--warn-soft); border-color: var(--warn-border); color: var(--warn-ink); }
.choice { display: flex; align-items: center; gap: .5rem; cursor: pointer; min-height: 44px; }
button, input:not([type=checkbox]):not([type=file]) { min-height: 44px; min-width: 0; padding: .5rem .85rem; border: 1px solid var(--line-strong); border-radius: var(--radius-1); font: inherit; }
input[type=file]::file-selector-button {
  margin-right: .65rem; padding: .4rem .85rem; min-height: 36px;
  border: 1px solid var(--brand-border); border-radius: 6px;
  background: var(--brand-soft); color: var(--brand); font: inherit; font-weight: 600; cursor: pointer;
}
button { cursor: pointer; justify-self: start; }
button:disabled { opacity: .55; cursor: not-allowed; }
.primary { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 600; }
.danger { background: var(--danger); border-color: var(--danger); color: #fff; font-weight: 600; }
[role=alert] { color: var(--danger); font-weight: 550; }
</style>
