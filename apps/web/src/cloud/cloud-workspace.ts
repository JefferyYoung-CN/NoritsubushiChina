import { parseBackupPackageV1, PLAINTEXT_WARNING, type BackupPackageV1, type ImportPreview }
  from '../../../../packages/application/backup.mjs';
import { isDateView, networkForDateView } from '../../../../packages/application/date-view.mjs';
import { decodeFacts, decodeRecord, planBasicSplit, type RecordFacts, type RecordLayer, type RecordMetadata,
  type UserRecord, type VehicleRef } from '../../../../packages/application/records.mjs';
import { freeze, requireValue } from '../../../../packages/application/validation.mjs';
import type { AdvancedRecordWrite } from '../integration/advanced-save';
import { createMappedCompute, EMPTY_REVIEWED, type CompletionResult } from '../integration/completion';
import { failureMessage, toLastSave, WorkspaceFailure, type Workspace, type WorkspaceOperation,
  type WorkspaceOptions, type WorkspaceSnapshot, type WorkspaceState } from '../integration/workspace';
import { currentCalculation } from '../stats/calculation';
import { ApiClientError, type ApiClient, type CloudRecord } from './api-client';

type Metadata = RecordMetadata & { readonly vehicleRef?: VehicleRef };
type Snapshot = Omit<WorkspaceSnapshot, 'facts'> & { readonly facts: RecordFacts };
type Batch = Awaited<ReturnType<ApiClient['confirmDeleteAll']>>;

export interface CloudWorkspaceOptions {
  client: ApiClient;
  reviewedFor?: WorkspaceOptions['reviewedFor'];
  onSessionInvalidated?: () => void;
}

export interface CloudWorkspace extends Workspace {
  writeAdvanced(record: AdvancedRecordWrite & Metadata): Promise<WorkspaceState>;
  editMetadata(layer: RecordLayer, id: string, patch: Metadata): Promise<WorkspaceState>;
  previewImport(text: string): Promise<ImportPreview>;
  requestImportChallenge: ApiClient['requestImportChallenge'];
  finishCloudImport(preview: unknown, confirmationCode: string): Promise<WorkspaceState>;
  requestDeleteAll: ApiClient['requestDeleteAll'];
  confirmDeleteAll(requestId: string, confirmText: string, code: string): Promise<Batch>;
}

function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function fact({ recordType, revision, updatedAt, ...value }: CloudRecord): UserRecord {
  return Object.freeze(value);
}

const idle: WorkspaceState = Object.freeze({ phase: 'idle', message: '', errorCode: null,
  retryable: false, snapshot: null, lastSave: null, failure: null });

export function createCloudWorkspace({ client, reviewedFor, onSessionInvalidated }: CloudWorkspaceOptions): CloudWorkspace {
  const listeners = new Set<(state: WorkspaceState) => void>();
  const previews = new WeakMap<object, BackupPackageV1>();
  let revisions = new Map<string, number>();
  let snapshot: Snapshot | null = null;
  let state = idle;
  let disposed = false;
  let revision = 0;
  let generation = 0;
  let queue = Promise.resolve();

  function active() {
    if (disposed) throw new WorkspaceFailure('E_ABORT', '云端工作区已关闭');
  }

  function current(): Snapshot {
    active();
    if (!snapshot) throw new WorkspaceFailure('E_STATUS', '请先打开云端工作区。');
    return snapshot;
  }

  function emit(next: WorkspaceState) {
    if (disposed) return state;
    state = Object.freeze(next);
    for (const listener of listeners) listener(state);
    return state;
  }

  function ready(lastSave: WorkspaceState['lastSave'] = null, message = '') {
    return emit({ ...idle, phase: 'ready', snapshot: current(), lastSave, message });
  }

  // 串行更新，避免旧响应覆盖后续修改，关闭后不再启动排队中的请求。
  function enqueue<T>(action: () => Promise<T>) {
    const task = queue.then(() => { active(); return action(); });
    queue = task.then(() => {}, () => {});
    return task;
  }

  function run(operation: WorkspaceOperation, action: () => Promise<WorkspaceState>) {
    return enqueue(action).catch((error: unknown) => {
      const code = error instanceof Error && 'code' in error && typeof error.code === 'string'
        ? error.code : 'E_UNKNOWN';
      const retryable = code !== 'E_PATH' && code !== 'E_UNAUTHENTICATED';
      const message = failureMessage(code, error, '云端操作失败，请重试。', operation);
      return emit({ ...idle, phase: 'error', snapshot, message, errorCode: code, retryable,
        failure: Object.freeze({ operation, code, message, retryable }) });
    });
  }

  async function reload() {
    emit({ ...idle, phase: 'opening', snapshot });
    const rows = await client.listAllRecords();
    active();
    const layers: Record<RecordLayer, UserRecord[]> = { basic: [], advanced: [] };
    for (const row of rows) layers[row.recordType].push(fact(row));
    const facts = decodeFacts(layers);
    revisions = new Map(rows.map(row => [row.id, row.revision]));
    snapshot = Object.freeze({ facts, revision: ++revision, derived: null, calculation: null });
    return ready();
  }

  function change(layer: RecordLayer, records: UserRecord[], metadataOnly = false) {
    const previous = current();
    const facts = Object.freeze({ ...previous.facts, [layer]: Object.freeze(records) });
    snapshot = Object.freeze({ revision: ++revision, facts, derived: metadataOnly ? previous.derived : null,
      calculation: metadataOnly ? previous.calculation : null });
  }

  function existing(layer: RecordLayer, id: string) {
    const row = current().facts[layer].find(item => item.id === id);
    const version = revisions.get(id);
    if (!row || version === undefined) throw new WorkspaceFailure('E_REFERENCE', '记录不存在');
    return { row, version };
  }

  async function append(layer: RecordLayer, row: UserRecord) {
    const rows = current().facts[layer];
    const saved = await client.putRecord(row.id, { ...row, recordType: layer });
    change(layer, [...rows, fact(saved)]);
    revisions.set(saved.id, saved.revision);
  }

  function reset() {
    revisions.clear();
    snapshot = null;
    emit(idle);
  }

  return {
    getState: () => state,
    isOpen: () => snapshot !== null,
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    open: () => run('open', async () => state.phase === 'ready' ? state : reload()),
    retry: () => run('open', reload),
    addRecord(view, command) {
      return run(command.layer === 'basic' ? 'save-basic' : 'save-advanced', async () => {
        const { layer } = command;
        const basic = layer === 'basic';
        const facts = current().facts;
        requireValue(isDateView(view) && !view.empty && view.routeAvailable && (!view.physicalLineId || basic)
          && [view.fromStationId, view.toStationId].every(id => view.stations.some(s => s.id === id && s.passengerAvailable)),
          'E_PATH', 'view', '没有可用的乘车径路。');
        const network = networkForDateView(view);
        const split = planBasicSplit(view, basic ? facts.basic : [], network && reviewedFor?.(network));
        const runs = split.runs.map(run => ({ ...run, id: newId() }));
        const rows = runs.map(run => decodeRecord({ ...run, occurredOn: view.onDate, networkSnapshotId: view.snapshotId,
          ...(view.physicalLineId ? { physicalLineId: view.physicalLineId, serviceLineIds: [] }
            : { serviceLineIds: [view.serviceLineId] }),
          note: command.note ?? '', vehicle: basic ? '' : command.vehicle ?? '' }, 'record', layer));
        // 逐段提交，失败时保留已成功的段，重试会按当前事实重新扣除。
        for (const row of rows) await append(layer, row);
        return ready(basic ? freeze(toLastSave({ ...split, runs })) : null);
      });
    },
    writeAdvanced(record) {
      return run('save-advanced', async () => {
        const row = decodeRecord({ ...record, id: newId() }, 'record', 'advanced');
        requireValue(!row.physicalLineId, 'E_FORMAT', 'record', '进阶记录需要服务线路。');
        await append('advanced', row);
        return ready();
      });
    },
    editMetadata(layer, id, patch) {
      return run('edit', async () => {
        const { row, version } = existing(layer, id);
        const allowed = layer === 'basic' ? ['note'] : ['note', 'vehicle', 'vehicleDetails', 'vehicleRef', 'rideDetails'];
        requireValue(Object.keys(patch).every(key => allowed.includes(key)), 'E_FORMAT', 'patch', '不可修改此字段。');
        const updated = decodeRecord({ ...row, ...patch }, 'record', layer);
        const saved = await client.putRecord(id, { ...updated, recordType: layer }, version);
        change(layer, current().facts[layer].map(item => item.id === id ? fact(saved) : item), true);
        revisions.set(id, saved.revision);
        return ready();
      });
    },
    removeRecord(layer, id) {
      return run('remove', async () => {
        existing(layer, id);
        await client.deleteRecord(id);
        change(layer, current().facts[layer].filter(item => item.id !== id));
        revisions.delete(id);
        return ready();
      });
    },
    calculate(network, onDate) {
      return run('calculate', async () => {
        const before = current();
        const compute = () => createMappedCompute(reviewedFor?.(network) ?? EMPTY_REVIEWED)(before.facts, network, onDate);
        let derived: CompletionResult;
        let inputRevision = before.revision;
        try {
          const result = await client.getStatistics(onDate);
          const { snapshotId, inputRevision: remoteRevision, onDate: date, ...completion } = result;
          inputRevision = remoteRevision;
          // 服务端聚合不含每条记录的贡献，只有同一拓扑下才能补齐。
          if (!completion.contributions.length && snapshotId === network.snapshotId && date <= network.knowledgeThrough) {
            completion.contributions = compute().contributions;
          }
          derived = Object.freeze(completion);
        } catch (error) {
          if (!(error instanceof ApiClientError && (error.status === 404 ||
            error.code === 'E_SNAPSHOT' || error.code === 'E_NOT_FOUND'))) throw error;
          derived = compute();
        }
        active();
        const context = { ...currentCalculation(onDate, derived.statistics.snapshotId), inputRevision };
        const calculation = freeze({ status: 'ready' as const, context, generation: ++generation, error: null });
        snapshot = Object.freeze({ ...before, derived, calculation });
        return ready();
      });
    },
    async exportBackup() {
      current();
      return client.exportBackup();
    },
    async previewImport(text) {
      const { facts, revision } = current();
      const backup = await parseBackupPackageV1(text);
      const preview = Object.freeze({ warning: '导入将覆盖云端全部现有记录，无法撤销。' + PLAINTEXT_WARNING,
        existingRecords: facts.basic.length + facts.advanced.length,
        incomingRecords: backup.manifest.counts.total, expectedRevision: revision });
      previews.set(preview, backup);
      return preview;
    },
    finishImport(_preview, confirmed) {
      return run('import', async () => {
        if (!confirmed) return ready(null, '已取消导入，云端记录未改变。');
        throw new WorkspaceFailure('E_CONFIRMATION', '请使用云端两因子导入，输入邮箱验证码后确认覆盖。');
      });
    },
    async requestImportChallenge() { current(); return client.requestImportChallenge(); },
    finishCloudImport(preview, confirmationCode) {
      return run('import', async () => {
        const before = current();
        const backup = preview && typeof preview === 'object' ? previews.get(preview) : undefined;
        if (!backup || !preview || typeof preview !== 'object' || !('expectedRevision' in preview)
          || preview.expectedRevision !== before.revision) throw new WorkspaceFailure('E_CONFLICT', '请重新预览备份。');
        requireValue(/^\d{6}$/.test(confirmationCode), 'E_FORMAT', 'confirmationCode', '请输入六位邮箱验证码。');
        await client.importBackup({ backup, confirmationCode });
        active();
        previews.delete(preview);
        // 替换已提交，重新拉取失败时也不得继续展示或编辑旧数据。
        snapshot = null;
        revisions.clear();
        try { return await reload(); }
        catch { throw new WorkspaceFailure('E_REFRESH', '导入已完成，重新读取云端记录失败，请刷新。'); }
      });
    },
    async requestDeleteAll() { current(); return client.requestDeleteAll(); },
    confirmDeleteAll(requestId, confirmText, code) {
      return enqueue(async () => {
        current();
        const result = await client.confirmDeleteAll(requestId, { confirmText, code });
        if (!disposed) {
          reset();
          disposed = true;
          onSessionInvalidated?.();
        }
        return result;
      });
    },
    dispose() {
      listeners.clear();
      reset();
      disposed = true;
    },
  };
}
