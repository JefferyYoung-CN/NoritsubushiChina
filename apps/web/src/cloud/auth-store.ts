import { object, requireValue, text } from '../../../../packages/application/validation.mjs';
import { resolveApiBaseUrl } from './config';

export interface CloudAccount {
  readonly accountId: string;
  readonly email: string;
  readonly createdAt: string;
}
export interface CloudSession {
  readonly token: string;
  readonly expiresAt: string;
}
export interface AuthState {
  readonly mode: 'local' | 'cloud';
  readonly account: CloudAccount | null;
  readonly token: string | null;
  readonly expiresAt: string | null;
  readonly apiBaseUrl: string | null;
}
export interface AuthStoreOptions {
  storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  apiBaseUrl?: string | null;
}

const KEY = 'noritsubushi.cloud.session.v1';
const empty = { account: null, token: null, expiresAt: null };

export function timestamp(value: unknown): string {
  const date = text(value, 'timestamp');
  requireValue(Number.isFinite(Date.parse(date)), 'E_FORMAT', 'timestamp', '无效的时间戳');
  return date;
}

export function decodeAccount(input: unknown): CloudAccount {
  const row = object(input, 'account');
  return Object.freeze({ accountId: text(row.accountId, 'accountId'), email: text(row.email, 'email'),
    createdAt: timestamp(row.createdAt) });
}

export function decodeSession(input: unknown): CloudSession {
  const row = object(input, 'session');
  return Object.freeze({ token: text(row.token, 'token'), expiresAt: timestamp(row.expiresAt) });
}

export function createAuthStore(options: AuthStoreOptions = {}) {
  const apiBaseUrl = options.apiBaseUrl === null ? null : resolveApiBaseUrl(options.apiBaseUrl);
  let storage = options.storage;
  let state: AuthState = Object.freeze({ mode: 'local', apiBaseUrl, ...empty });
  try {
    if (storage === undefined) storage = globalThis.localStorage;
    const raw = storage?.getItem(KEY);
    if (raw) {
      const row = object(JSON.parse(raw), 'session');
      const session = decodeSession(row);
      if (Date.parse(session.expiresAt) > Date.now()) {
        state = Object.freeze({ ...state, ...session, account: decodeAccount(row.account),
          mode: apiBaseUrl ? 'cloud' : 'local' });
      } else storage?.removeItem(KEY);
    }
  } catch { /* 禁用存储或缓存损坏时保持本地模式。 */ }

  const listeners = new Set<(state: AuthState) => void>();
  function publish(next: AuthState) {
    state = Object.freeze(next);
    for (const listener of listeners) listener(state);
  }

  return {
    getState: () => state,
    setMode(mode: AuthState['mode']) { publish({ ...state, mode }); },
    setSession(account: CloudAccount, session: CloudSession) {
      const saved = { ...decodeSession(session), account: decodeAccount(account) };
      try { storage?.setItem(KEY, JSON.stringify(saved)); } catch { /* 会话仍在内存中有效。 */ }
      publish({ ...state, ...saved, mode: 'cloud' });
    },
    clearSession() {
      try { storage?.removeItem(KEY); } catch { /* 仍然清除内存中的凭据。 */ }
      publish({ ...state, ...empty, mode: 'local' });
    },
    subscribe(listener: (state: AuthState) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
