import { computed, ref, shallowRef } from 'vue';
import { ApiClientError, createApiClient, type ApiClient } from './api-client';
import { createAuthStore, type AuthState, type AuthStoreOptions } from './auth-store';
import { createCloudWorkspace, type CloudWorkspaceOptions } from './cloud-workspace';
import { resolveApiBaseUrl } from './config';

interface Options extends AuthStoreOptions {
  fetchImpl?: typeof fetch;
  onWorkspaceChange?: () => void;
}

export function useCloudController({ apiBaseUrl, fetchImpl, storage, onWorkspaceChange }: Options = {}) {
  const baseUrl = apiBaseUrl === null ? null : resolveApiBaseUrl(apiBaseUrl);
  const enabled = baseUrl !== null;
  const store = createAuthStore({ apiBaseUrl: baseUrl, storage });
  const state = shallowRef(store.getState());
  const mode = computed(() => state.value.mode);
  const account = computed(() => enabled ? state.value.account : null);
  const expiresAt = computed(() => enabled ? state.value.expiresAt : null);
  const authenticated = computed(() => Boolean(account.value && state.value.token));
  const busy = ref(false);
  const statusMessage = ref('');
  const errorMessage = ref('');

  store.subscribe(next => {
    state.value = next;
    onWorkspaceChange?.();
  });

  function clearSession(message: string, expired = false) {
    statusMessage.value = expired ? '' : message;
    errorMessage.value = expired ? message : '';
    store.clearSession();
  }

  function unauthorized() {
    clearSession('登录状态已失效，请重新验证邮箱登录。', true);
  }

  const client = baseUrl ? createApiClient({
    baseUrl, fetchImpl, getToken: () => state.value.token, onUnauthorized: unauthorized,
  }) : null;

  async function run(action: (api: ApiClient) => Promise<void>) {
    if (busy.value || !client) return;
    const initial = state.value;
    busy.value = true;
    statusMessage.value = '';
    errorMessage.value = '';
    try {
      await action(client);
    } catch (error) {
      // 带令牌的 401 已触发回调，匿名登录的 401 在这里处理。
      if (initial !== state.value) return;
      if (error instanceof ApiClientError && error.status === 401) unauthorized();
      else errorMessage.value = error instanceof ApiClientError
        ? error.message : '云端请求失败，请检查网络后重试。';
    } finally {
      busy.value = false;
    }
  }

  function register(email: string, registrationCode: string) {
    return run(async api => {
      const result = await api.registerWithCode({ email, registrationCode });
      store.setSession(result.account, result.session);
      statusMessage.value = '注册成功，已登录云端账号。';
    });
  }

  function sendLoginCode(email: string) {
    return run(async api => {
      await api.requestLoginChallenge({ email });
      statusMessage.value = '请查收邮箱中的 6 位登录验证码。';
    });
  }

  function login(email: string, code: string) {
    return run(async api => {
      const result = await api.loginWithCode({ email, code });
      store.setSession(result.account, result.session);
      statusMessage.value = '登录成功，已切换至云端保存。';
    });
  }

  function logout() {
    return run(async api => {
      await api.logoutCurrent();
      clearSession('当前设备已登出，已切回本机保存。');
    });
  }

  function sendEmailChange(newEmail: string) {
    return run(async api => {
      await api.requestEmailChange({ newEmail });
      statusMessage.value = '请分别查收旧邮箱和新邮箱的验证码。';
    });
  }

  function confirmEmailChange(oldCode: string, newCode: string) {
    return run(async api => {
      await api.verifyEmailChange({ oldCode, newCode });
      clearSession('邮箱更换成功，全部设备需使用新邮箱重新登录。');
    });
  }

  function switchMode(nextMode: AuthState['mode']) {
    if (busy.value || mode.value === nextMode || !authenticated.value) return;
    errorMessage.value = '';
    statusMessage.value = nextMode === 'cloud' ? '已切换至云端保存。' : '已切换至本机保存。';
    store.setMode(nextMode);
  }

  function createActiveCloudWorkspace({ reviewedFor }: Pick<CloudWorkspaceOptions, 'reviewedFor'> = {}) {
    if (!client || !authenticated.value || mode.value !== 'cloud') return null;
    return createCloudWorkspace({
      client, reviewedFor,
      onSessionInvalidated: () => clearSession('全部云端记录已彻底删除，账号保留，所有设备已退出。'),
    });
  }

  return { enabled, mode, account, expiresAt, busy, statusMessage, errorMessage, authenticated,
    register, sendLoginCode, login, logout, sendEmailChange, confirmEmailChange, switchMode,
    createActiveCloudWorkspace };
}
