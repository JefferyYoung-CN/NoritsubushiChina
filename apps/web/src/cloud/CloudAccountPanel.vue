<script setup lang="ts">
import { ref, watch } from 'vue';
import type { CloudAccount } from './auth-store';
import { CLOUD_SERVER, PRIVACY_NOTICE_PARAGRAPHS, PRIVACY_NOTICE_VERSION } from './config';

const props = defineProps<{
  mode: 'local' | 'cloud';
  account: CloudAccount | null;
  expiresAt: string | null;
  busy: boolean;
  statusMessage: string;
  errorMessage: string;
}>();
const emit = defineEmits<{
  register: [payload: { email: string; registrationCode: string }];
  'send-login-code': [email: string];
  login: [payload: { email: string; code: string }];
  logout: [];
  'switch-mode': [mode: 'local' | 'cloud'];
  'send-email-change': [newEmail: string];
  'confirm-email-change': [payload: { oldCode: string; newCode: string }];
}>();

const registering = ref(false);
const email = ref('');
const code = ref('');
const registrationCode = ref('');
const privacy = ref(false);
const sensitive = ref(false);
const newEmail = ref('');
const oldCode = ref('');
const newCode = ref('');

watch([registering, email], () => {
  privacy.value = sensitive.value = false;
  code.value = '';
});
watch(registering, () => { registrationCode.value = ''; });
watch(() => props.account, () => {
  registering.value = false;
  email.value = newEmail.value = oldCode.value = newCode.value = '';
});
watch(newEmail, () => { oldCode.value = newCode.value = ''; });

function register() {
  if (privacy.value && sensitive.value && !props.busy) emit('register', {
    email: email.value, registrationCode: registrationCode.value,
  });
}
</script>

<template>
  <section aria-label="云端账号">
    <h2>云端账号</h2>
    <fieldset v-if="!account" :disabled="busy">
      <legend>验证邮箱</legend>
      <div class="buttons">
        <button type="button" :aria-pressed="!registering" @click="registering = false">邮箱登录</button>
        <button type="button" :aria-pressed="registering" @click="registering = true">邀请码注册</button>
      </div>
      <form v-if="registering" @submit.prevent="register">
        <label>注册邮箱<input v-model.trim="email" type="email" autocomplete="email" required /></label>
        <label>维护者发放的注册码
          <input v-model.trim="registrationCode" placeholder="RC-XXXX-XXXX" required />
        </label>
        <div class="info">
          隐私告知摘要（{{ PRIVACY_NOTICE_VERSION }}）
          <p v-for="paragraph in PRIVACY_NOTICE_PARAGRAPHS" :key="paragraph">{{ paragraph }}</p>
        </div>
        <label class="choice">
          <input v-model="privacy" type="checkbox" required />
          我已阅读并同意隐私告知摘要。
        </label>
        <label class="choice">
          <input v-model="sensitive" type="checkbox" required />
          我明确知悉并同意将乘车记录发送至 {{ CLOUD_SERVER }}并加密保存（非端到端加密，运营方技术上可及）。
        </label>
        <p v-if="!privacy || !sensitive" class="warning">请分别勾选以上两项隐私同意后再提交注册。</p>
        <button type="submit" :disabled="busy || !privacy || !sensitive || !registrationCode">提交注册</button>
      </form>
      <template v-else>
        <form @submit.prevent="emit('send-login-code', email)">
          <label>登录邮箱<input v-model.trim="email" type="email" autocomplete="email" required /></label>
          <button type="submit">发送 6 位登录验证码</button>
        </form>
        <form @submit.prevent="emit('login', { email, code })">
          <label>6 位登录验证码
            <input v-model="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]{6}" required />
          </label>
          <button type="submit" :disabled="!email || !/^\d{6}$/.test(code)">登录</button>
        </form>
      </template>
    </fieldset>
    <fieldset v-else :disabled="busy">
      <legend>{{ account.email }}</legend>
      <p>会话到期时间
        <time v-if="expiresAt" :datetime="expiresAt">{{ new Date(expiresAt).toLocaleString('zh-CN') }}</time>
        <span v-else>未知</span>
      </p>
      <h3>存储方式</h3>
      <div class="buttons">
        <button type="button" :aria-pressed="mode === 'local'" @click="emit('switch-mode', 'local')">本机保存（方式 B）</button>
        <button type="button" :aria-pressed="mode === 'cloud'" @click="emit('switch-mode', 'cloud')">云端保存（方式 A）</button>
      </div>
      <p class="info">云端账号与本机浏览器记录相互独立，切换不会自动合并；如需迁移请使用下方备份导入/导出。</p>
      <button type="button" @click="emit('logout')">登出当前设备</button>
      <details>
        <summary>更换邮箱</summary>
        <p class="warning">更换成功后，全部设备需重新登录。</p>
        <form @submit.prevent="emit('send-email-change', newEmail)">
          <label>新邮箱<input v-model.trim="newEmail" type="email" required /></label>
          <button type="submit">向旧邮箱和新邮箱发送验证码</button>
        </form>
        <form @submit.prevent="emit('confirm-email-change', { oldCode, newCode })">
          <label>旧邮箱验证码<input v-model="oldCode" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required /></label>
          <label>新邮箱验证码<input v-model="newCode" inputmode="numeric" maxlength="6" pattern="[0-9]{6}" required /></label>
          <button type="submit" :disabled="!newEmail || !/^\d{6}$/.test(oldCode) || !/^\d{6}$/.test(newCode)">确认更换邮箱</button>
        </form>
      </details>
    </fieldset>
    <p role="status" aria-live="polite">{{ busy ? '正在处理…' : statusMessage }}</p>
    <p role="alert">{{ errorMessage }}</p>
  </section>
</template>

<style scoped>
section { display: grid; gap: .85rem; overflow-wrap: anywhere; }
fieldset, form, label { display: grid; gap: .65rem; min-width: 0; }
fieldset { padding: 1.15rem 1.25rem; border: 1px solid var(--line); border-radius: var(--radius-2); background: var(--surface-2); margin: 0; }
legend { font-weight: 700; color: var(--ink); padding: 0 .35rem; }
form { margin-top: .5rem; }
p, h3 { margin: 0; }
.buttons, .choice { display: flex; gap: .55rem; align-items: center; }
.buttons { flex-wrap: wrap; }
.choice, summary, button { cursor: pointer; min-height: 44px; }
summary { line-height: 44px; font-weight: 600; color: var(--brand); }
button, input:not([type=checkbox]) { min-height: 44px; min-width: 0; padding: .5rem .8rem; border: 1px solid var(--line-strong); border-radius: var(--radius-1); font: inherit; }
button[aria-pressed=true], button[type=submit] { background: var(--brand); border-color: var(--brand); color: #fff; font-weight: 600; }
button:disabled { cursor: not-allowed; opacity: .55; }
.info p { margin-top: .5rem; }
.info, .warning { padding: .65rem .85rem; border-radius: var(--radius-1); font-size: .86rem; background: var(--info-soft); border: 1px solid var(--info-border); color: var(--info-ink); }
.warning { background: var(--warn-soft); border-color: var(--warn-border); color: var(--warn-ink); }
[role=status]:empty, [role=alert]:empty { margin-block: -.4rem; }
[role=alert] { color: var(--danger); font-weight: 550; }
</style>
