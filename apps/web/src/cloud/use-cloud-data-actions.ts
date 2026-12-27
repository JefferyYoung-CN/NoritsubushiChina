import { shallowReactive } from 'vue';
import { describeBackupFailure } from '../backup/backup-machine';
import { ApiClientError } from './api-client';
import type { CloudWorkspace } from './cloud-workspace';

type Preview = Awaited<ReturnType<CloudWorkspace['previewImport']>>;
type Challenge = Awaited<ReturnType<CloudWorkspace['requestDeleteAll']>>;

export function useCloudDataActions(workspace: () => CloudWorkspace | undefined,
  today: () => string, afterImport: () => Promise<void>) {
  // 预览对象是工作区 WeakMap 的键，必须保留原始引用。
  const state = shallowReactive({
    importPreview: null as Preview | null, deleteChallenge: null as Challenge | null,
    busy: false, message: '', errorMessage: '',
  });

  function reset() {
    state.importPreview = state.deleteChallenge = null;
    state.message = state.errorMessage = '';
    state.busy = false;
  }

  async function run(action: (target: CloudWorkspace) => Promise<void>, inspecting = false) {
    const target = workspace();
    if (!target || state.busy) return;
    state.busy = true;
    state.message = state.errorMessage = '';
    try {
      await action(target);
    } catch (error) {
      if (target !== workspace()) return;
      state.errorMessage = error instanceof ApiClientError ? error.message
        : inspecting ? describeBackupFailure(error).message : '云端操作失败，请重试。';
    } finally {
      if (target === workspace()) state.busy = false;
    }
  }

  const actions = {
    export: () => run(async target => {
      const { text, filename } = await target.exportBackup(today());
      if (target !== workspace()) return;
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        state.message = '已发起云端备份下载。';
      } finally { URL.revokeObjectURL(url); }
    }),
    inspectImport: (text: string) => run(async target => {
      const preview = await target.previewImport(text);
      if (target === workspace()) state.importPreview = preview;
    }, true),
    sendImportCode: () => run(async target => {
      await target.requestImportChallenge();
      if (target === workspace()) state.message = '请查收邮箱中的 6 位导入确认码。';
    }),
    confirmImport: (code: string) => run(async target => {
      const result = await target.finishCloudImport(state.importPreview, code);
      if (target !== workspace()) return;
      if (result.phase !== 'ready') {
        state.errorMessage = result.message;
        if (!result.snapshot || result.errorCode === 'E_CONFLICT') state.importPreview = null;
        return;
      }
      state.importPreview = null;
      state.message = '云端备份已导入。';
      await afterImport();
    }),
    cancelImport: reset,
    requestDeleteAll: () => run(async target => {
      const challenge = await target.requestDeleteAll();
      if (target === workspace()) state.deleteChallenge = challenge;
    }),
    confirmDeleteAll: ({ requestId, confirmText, code }: Pick<Challenge, 'requestId' | 'confirmText'> & { code: string }) =>
      run(async target => {
        // 成功时工作区通过 onSessionInvalidated 清除会话并切回本机。
        await target.confirmDeleteAll(requestId, confirmText, code);
      }),
    cancelDeleteAll: reset,
  };
  return { state, actions, reset };
}
