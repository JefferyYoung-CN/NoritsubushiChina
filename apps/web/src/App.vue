<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, shallowRef } from 'vue';
import type { TransitNetwork } from '../../../packages/application/reader.mjs';
import { ATTRIBUTION } from '../../../packages/application/development-input.mjs';
import { errorFeedback, type InputLoader, type InputOverview } from './input';
import type { LoadedNetwork, NetworkSource } from './network-loader';
import { assetHref } from './transit-pilot';
import { loadNetworkInput, networkOverview, reviewedFor } from './integration/network-input';
import { useMapGeometry } from './integration/use-map-geometry';
import { PAGE_COPY, EARLIEST_DATE, clampDate, clampToWindow, coverageWindow, dateBounds, defaultDate, envelopeNotice, rideDateError, rideDateLimit, sourceLabel, stepView, VIEWS, viewAvailability, type ActiveView, type CoverageWindow } from './integration/app-state';
import { serviceCandidates } from './integration/trip';
import { buildPhysicalTrip } from './records/physical-route';
import { createWorkspace, type Workspace, type WorkspaceState } from './integration/workspace';
import { useSessionActions } from './integration/session-actions';
import { isAdvancedRecordInput, runAdvancedSave } from './integration/advanced-save';
import { currentCalculation, describeCalculation } from './stats/calculation';
import { buildDimensionStatistics } from './stats/dimensions';
import type { StatisticsData, StatisticsScope } from './stats/statistics';
import type { RecordMetadata, RideDetails, VehicleDetails, VehicleRef } from '../../../packages/application/records.mjs';
import { buildSupplementPatch, hasVehicleDetails } from './advanced/ride-details';
import type { LastSave } from './records/save-plan';
import type { RecordLayer } from './records/record-commands';
import { useBackupActions } from './integration/backup-actions';
import OverviewPanel from './integration/OverviewPanel.vue';
import SnapshotSummary from './integration/SnapshotSummary.vue';
import RecordsPanel from './records/RecordsPanel.vue';
import SavedRecordsPanel, { type RecordEditFeedback } from './records/SavedRecordsPanel.vue';
import StatsPanel from './stats/StatsPanel.vue';
import CloudAccountPanel from './cloud/CloudAccountPanel.vue';
import CloudDataActions from './cloud/CloudDataActions.vue';
import { useCloudController } from './cloud/use-cloud-controller';
import { useCloudDataActions } from './cloud/use-cloud-data-actions';
import BackupPanel from './backup/BackupPanel.vue';
import AdvancedPanel from './advanced/AdvancedPanel.vue';
import AppFooter from './integration/AppFooter.vue';
import type { ServiceCandidate } from './advanced/chain';
import { throughPairText } from './advanced/throughPairText';
import type { PendingItem } from './advanced/panelTypes';
import { pendingReasonLabel } from './integration/completion';
import { describeRouteCompletion } from './integration/route-completion';
import RecordRouteSelector from './records/RecordRouteSelector.vue';
import DateField from './components/DateField.vue';
import CompletionMapPanel from './map/CompletionMapPanel.vue';
const props = defineProps<{ loadInput?: InputLoader; apiBaseUrl?: string; cloudFetch?: typeof fetch }>();
type LoadState = { kind: 'loading' } | { kind: 'ready'; overview: InputOverview }
  | { kind: 'error'; code: string; message: string; retryable: boolean };
const state = shallowRef<LoadState>({ kind: 'loading' });
const feedback = ref<InstanceType<typeof OverviewPanel>>();
const network = shallowRef<TransitNetwork | null>(null);
const view = ref<ActiveView>('advanced');
const page = computed(() => PAGE_COPY[view.value]);
const COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';
const attributionPrefix = ATTRIBUTION.slice(0, ATTRIBUTION.indexOf(COPYRIGHT_URL));
const coordinateTableHref = computed(() => {
  const url = overview.value?.coordinateTableUrl;
  return url ? assetHref(url) : null;
});
const session = shallowRef<WorkspaceState>({ phase: 'idle', message: '', errorCode: null, retryable: false, snapshot: null });
const status = ref('');
const busy = ref(false);
const savedRecordId = ref('');
const lastSave = ref<LastSave | null>(null);
const advancedSaved = ref<{ recordId: string; message: string; occurredOn: string } | null>(null);
const advancedError = ref('');
const vehicleFeedback = ref<{ ok: boolean; message: string } | null>(null);
let savedVehicleOnPrompt = false;
const editFeedback = ref<RecordEditFeedback | null>(null);
let editFeedbackSeq = 0;
const snapshotError = ref('');
const loadingDate = '正在读取该日期的线网数据…';
const statsScope = ref<StatisticsScope>({ basis: 'mileage', area: 'all', includeRetired: true });
let loadedNetworks: LoadedNetwork | undefined;
const pageDates = ref<Record<ActiveView, string>>({ records: '', saved: '', stats: '', map: '', backup: '', advanced: '' });
const geometry = useMapGeometry({ view: () => view.value, network: () => network.value, loaded: () => loadedNetworks, loader: () => loader });
const activeSectionGeometry = geometry.sections;
const sectionGeometryTableHref = computed(() => overview.value?.sectionGeometryTableUrl
  ? assetHref(overview.value.sectionGeometryTableUrl) : null);
const onDate = computed(() => pageDates.value[view.value]);
const trip = ref({ fromStationId: '', toStationId: '', physicalLineId: '' });
let loader: NetworkSource | undefined;
let workspace: Workspace | undefined;
const cloud = useCloudController({ apiBaseUrl: props.apiBaseUrl ?? import.meta.env.VITE_API_BASE_URL,
  fetchImpl: props.cloudFetch, onWorkspaceChange: () => { void switchActiveWorkspace(); } });
const inCloud = computed(() => cloud.enabled && cloud.mode.value === 'cloud' && cloud.authenticated.value);
let cloudWorkspace: ReturnType<typeof cloud.createActiveCloudWorkspace> | undefined;
const data = useCloudDataActions(() => cloudWorkspace ?? undefined, () => pageDates.value.backup, () => recalculate());
const recordCount = computed(() => (session.value.snapshot?.facts.basic.length ?? 0)
  + (session.value.snapshot?.facts.advanced.length ?? 0));
let active: AbortController | undefined;
let requestId = 0, dateRequest = 0;
let disposed = false;
let activeTimer: ReturnType<typeof setTimeout> | undefined;
const { state: backup, exportBackup, inspectImport, confirmImport, cancelImport, dispatch: dispatchBackup } = useBackupActions({
  workspace: () => workspace, exportedOn: () => pageDates.value.backup, report: message => { status.value = message; },
  // 导入后重算：组合式函数在其后初始化，用惰性箭头避免 setup 期就求值。
  afterImport: () => recalculate(),
});
const overview = computed(() => (state.value.kind === 'ready' ? state.value.overview : null));
const error = computed(() => (state.value.kind === 'error'
  ? { code: state.value.code, message: state.value.message, retryable: state.value.retryable } : null));
const workspaceOpen = computed(() => session.value.snapshot !== null);
const { calculating, failure, failureAction, unsavedNotice, addRecord, recalculate,
  autoRecalculateIfStale, resetForReload, resetAutoAttempt, invalidate } = useSessionActions({
  workspace: () => workspace,
  network: () => network.value,
  onDate: () => onDate.value,
  workspaceOpen: () => workspaceOpen.value,
  snapshotError: () => snapshotError.value,
  currentView: () => tripView.value,
  retryWorkspace: () => { void retryWorkspace(); },
  busy, status, session, lastSave, savedRecordId,
});
const feedbackErrorCode = computed(() => error.value?.code ?? failure.value?.code ?? session.value.errorCode ?? null);
const coverage = computed<CoverageWindow | null>(() => (loadedNetworks
  ? coverageWindow(loadedNetworks.coverage)
  : (network.value ? { min: EARLIEST_DATE, max: network.value.knowledgeThrough } : null)));
const bounds = computed(() => dateBounds(coverage.value, onDate.value));
const rideDateMax = computed(() => rideDateLimit(bounds.value.max));
const advancedServices = computed<readonly ServiceCandidate[]>(() =>
  (network.value ? serviceCandidates(network.value, onDate.value) : []));
const advancedPending = computed<readonly PendingItem[]>(() =>
  (session.value.snapshot?.derived?.pending ?? []).map(row => ({ ...row, message: pendingReasonLabel(row.reason) })));
const tripResult = computed(() => {
  const current = network.value;
  if (!current || snapshotError.value || !onDate.value || !trip.value.fromStationId || !trip.value.toStationId || !trip.value.physicalLineId) return null;
  return buildPhysicalTrip(current, { onDate: onDate.value, ...trip.value });
});
const tripView = computed(() => (tripResult.value?.ok ? tripResult.value.view : null));
const basicDateError = computed(() => rideDateError(tripView.value?.onDate ?? onDate.value, rideDateMax.value));
const tripMessage = computed(() => (tripResult.value && !tripResult.value.ok ? tripResult.value.message : ''));
const expected = computed(() => currentCalculation(onDate.value, network.value?.snapshotId ?? ''));
const routeCompletion = computed(() => describeRouteCompletion({ derived: session.value.snapshot?.derived ?? null,
  calculation: session.value.snapshot?.calculation ?? null, expected: expected.value, busy: busy.value,
  phase: session.value.phase }));
const calculation = computed(() => {
  const view = describeCalculation(session.value.snapshot?.calculation ?? null, session.value.snapshot?.derived ?? null, expected.value);
  if (!calculating.value || !expected.value.onDate) return view;
  // 重算进行中：复用统计页现成的计算状态区域播报进度，读屏不会停在旧结果上。
  return { ...view, kind: 'running' as const, message: `正在计算 ${expected.value.onDate} 的统计…`, retryable: false };
});
const statsData = computed(() => (session.value.snapshot?.derived?.statistics ?? null) as StatisticsData | null);
const statsDimensions = computed(() => {
  const current = network.value;
  const derived = session.value.snapshot?.derived ?? null;
  return current && derived ? buildDimensionStatistics(current, derived) : null;
});
const cityNames = computed(() => new Map((network.value?.cities ?? []).map(city => [city.id, city.name] as const)));
const entryViews = VIEWS;
const availability = computed(() => entryViews.map(entry => ({ ...entry, ...viewAvailability(entry.id, { hasNetwork: overview.value !== null, workspaceOpen: workspaceOpen.value, hasTrip: tripView.value !== null, snapshotAvailable: entry.id !== view.value || !snapshotError.value }) })));
const throughServicePairs = computed(() => (network.value ? reviewedFor(network.value.snapshotId)?.throughServicePairs ?? [] : []));
const throughPairNote = computed(() => throughPairText(network.value, throughServicePairs.value));
const envelopeCoverage = computed(() => {
  const current = network.value;
  if (!current) return null;
  // 索引只在真实加载路径里存在；注入式加载（含测试）没有索引时按“未声明覆盖”处理。
  const entry = (loadedNetworks?.index?.entries ?? []).find(row => row.snapshotId === current.snapshotId);
  return entry ? { from: entry.coverageFrom, to: entry.coverageTo } : null;
});
const notice = computed(() => (overview.value
  ? envelopeNotice({ sourceKind: overview.value.sourceKind, snapshotId: overview.value.snapshotId,
    onDate: onDate.value, coverage: envelopeCoverage.value, preview: network.value?.sourceUse?.preview })
  : null));
const sourceBadge = computed(() => (overview.value ? sourceLabel(overview.value.sourceKind) : ''));
async function readInput(signal: AbortSignal): Promise<{ overview: InputOverview; network: TransitNetwork | null }> {
  if (props.loadInput) return { overview: await props.loadInput(signal), network: null };
  const result = await loadNetworkInput(loader, signal);
  loader = result.loader;
  loadedNetworks = result.data;
  return result;
}
async function load(moveFocus = false): Promise<void> {
  const id = ++requestId;
  ++dateRequest;
  active?.abort();
  const controller = new AbortController();
  active = controller;
  // 重新加载视为新的数据会话：上一次保存的待重试载荷与失败提示都不再适用。
  resetForReload();
  editFeedback.value = null;
  state.value = { kind: 'loading' };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { reject(new Error('E_TIMEOUT')); controller.abort(); }, 15_000);
      activeTimer = timer;
    });
    const result = await Promise.race([readInput(controller.signal), timeout]);
    if (disposed || id !== requestId) return;
    state.value = { kind: 'ready', overview: result.overview };
    if (result.network) {
      network.value = result.network;
      // 各视图共用同一个默认业务日期：浏览器本地「今天」，再夹到已加载包声明的覆盖窗口。
      const today = defaultDate(result.network);
      const clampWindow = loadedNetworks ? coverageWindow(loadedNetworks.coverage) : null;
      const initialDate = clampWindow ? clampToWindow(today, clampWindow) : today;
      for (const entry of VIEWS) pageDates.value[entry.id] ||= initialDate;
      await selectDate(false);
      await openWorkspace();
    }
  } catch (error: unknown) {
    if (disposed || id !== requestId) return;
    state.value = { kind: 'error', ...errorFeedback(error) };
    moveFocus = true;
  } finally {
    clearTimeout(timer);
  }
  if (moveFocus && !disposed && id === requestId) {
    await nextTick();
    if (!disposed && id === requestId) feedback.value?.focusFeedback(state.value.kind === 'error' ? 'error' : 'loaded');
  }
}
async function switchActiveWorkspace() {
  if (disposed) return;
  workspace?.dispose();
  workspace = cloudWorkspace = undefined;
  resetForReload(); restartAdvanced();
  savedRecordId.value = ''; lastSave.value = editFeedback.value = null;
  dispatchBackup({ type: 'reset' }); data.reset();
  await openWorkspace();
}
async function openWorkspace() {
  const target = ensureWorkspace();
  session.value = target.getState();
  const opened = await target.open();
  if (target === workspace && opened.phase === 'ready') await refreshStatistics();
}
const refreshStatistics = () => inCloud.value ? recalculate() : autoRecalculateIfStale();
function ensureWorkspace(): Workspace {
  if (!workspace) {
    const options = { reviewedFor: (selected: TransitNetwork) => reviewedFor(selected.snapshotId) };
    if (inCloud.value) workspace = cloudWorkspace = cloud.createActiveCloudWorkspace(options)!;
    else workspace = createWorkspace({ indexedDB: globalThis.indexedDB, ...options });
    workspace.subscribe(next => { session.value = next; });
  }
  return workspace;
}
async function openView(next: ActiveView): Promise<void> {
  const entry = availability.value.find(row => row.id === next);
  if (!entry?.enabled) { status.value = entry?.reason || '该视图暂不可用'; return; }
  const previousDate = onDate.value;
  view.value = next;
  editFeedback.value = null;
  document.title = `${entry.label} · 线网数据概览`;
  status.value = `已切换到${entry.label}`;
  await selectDate(previousDate !== onDate.value);
  if (view.value !== next) return;
  if (entry.needs !== 'network') {
    const target = ensureWorkspace();
    // 只有「存储端口确实没打开」才重开：某次保存/重算失败也会把 phase 置为 error，
    // 若按 phase 判断，切页就会重新 open 并清掉失败横幅与「重试保存」入口，而待重试载荷还在内存里。
    if (!target.isOpen()) {
      const opened = await target.open();
      if (target === workspace && inCloud.value && opened.phase === 'ready') await recalculate();
      status.value = session.value.phase === 'ready' ? `${entry.label}已就绪` : session.value.message;
    }
  }
  // 回到统计相关页面时再核对一次；同一输入不会重复触发（去重键在 session-actions）。
  await autoRecalculateIfStale();
}
async function retryWorkspace(): Promise<void> {
  const next = await ensureWorkspace().retry();
  if (next.phase !== 'ready') { status.value = next.message; return; }
  // 重新打开视为新的输入周期：同一输入允许再自动补算一次。
  resetAutoAttempt();
  status.value = inCloud.value ? '云端工作区已打开' : '本地工作区已打开；可显式重新计算统计';
  await refreshStatistics();
}
function nextEnabledView(from: ActiveView, delta: number): ActiveView {
  let candidate = stepView(from, delta);
  for (let guard = 0; guard < availability.value.length; guard += 1) {
    const entry = availability.value.find(row => row.id === candidate);
    if (entry?.enabled) return candidate;
    candidate = stepView(candidate, delta);
  }
  return from;
}
function onTabKey(event: KeyboardEvent): void {
  const delta = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
  if (delta === 0) return;
  event.preventDefault();
  const target = nextEnabledView(view.value, delta);
  if (target === view.value) return;
  void openView(target); // 焦点跟随同步切页，不等待工作区打开。
  if (view.value === target) document.getElementById(`tab-${target}`)?.focus();
}
async function setDate(next: string): Promise<void> {
  pageDates.value[view.value] = coverage.value ? clampToWindow(next, coverage.value) : clampDate(next, network.value);
  await selectDate(true);
}
async function selectDate(recompute: boolean): Promise<void> {
  const request = ++dateRequest;
  snapshotError.value = '';
  if (loader && loadedNetworks) {
    try {
      const selected = loader.select(onDate.value);
      if (loader.ensureDate && !loadedNetworks.networks.has(selected.snapshotId)) {
        snapshotError.value = loadingDate;
        await loader.ensureDate(onDate.value);
        if (disposed || request !== dateRequest) return;
        snapshotError.value = '';
      }
      const selectedNetwork = loadedNetworks.networks.get(selected.snapshotId);
      if (!selectedNetwork) throw new Error('已验证快照内容缺失');
      network.value = selectedNetwork;
      state.value = { kind: 'ready', overview: networkOverview(loader, loadedNetworks, selectedNetwork) };
    } catch {
      if (disposed || request !== dateRequest) return;
      trip.value = { fromStationId: '', toStationId: '', physicalLineId: '' };
      snapshotError.value = `没有覆盖所选日期的已验证快照，或线网读取失败，无法记录或重算；请重新选择日期重试。临时起终点已清空。当前仍生效的快照：${network.value?.snapshotId ?? '无'}。`;
    }
  }
  if (recompute) status.value = `当前页日期为 ${onDate.value}`;
  if (recompute && !snapshotError.value) await recalculate();
}
async function removeRecord(layer: RecordLayer, id: string): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  if (editFeedback.value?.layer === layer && editFeedback.value?.id === id) editFeedback.value = null;
  const next = await workspace!.removeRecord(layer, id);
  if (next.phase === 'ready') {
    await recalculate();
    status.value = session.value.phase === 'ready' ? '记录已删除，统计已更新' : `记录已删除；${session.value.message}`;
  } else status.value = next.message;
  busy.value = false;
}
async function editRecord(layer: RecordLayer, id: string, patch: RecordMetadata): Promise<void> {
  if (busy.value) return;
  busy.value = true;
  editFeedback.value = null;
  try {
    const next = await workspace!.editMetadata(layer, id, patch);
    const message = next.phase === 'ready'
      ? (layer === 'basic' ? '备注已保存' : '备注与乘车信息已保存')
      : `${next.message}（输入已保留，可重试保存）`;
    editFeedback.value = { seq: ++editFeedbackSeq, layer, id, ok: next.phase === 'ready', message };
    status.value = next.phase === 'ready' ? message : next.message;
  } finally {
    busy.value = false;
  }
}
async function saveVehicle(id: string, details: VehicleDetails, rideDetails?: RideDetails, vehicleRef?: VehicleRef): Promise<void> {
  if (busy.value || advancedSaved.value?.recordId !== id) return;
  busy.value = true;
  vehicleFeedback.value = null;
  try {
    const next = await workspace!.editMetadata(
      'advanced',
      id,
      buildSupplementPatch(details, rideDetails, { hadVehicle: savedVehicleOnPrompt, vehicleRef }),
    );
    if (next.phase === 'ready') savedVehicleOnPrompt = hasVehicleDetails(details);
    vehicleFeedback.value = { ok: next.phase === 'ready', message: next.phase === 'ready'
      ? '车辆与乘车信息已保存，可在「查看记录」中查看和修改。' : `${next.message} 可重试保存附加信息；乘车记录已保留。` };
  } finally { busy.value = false; }
}
async function onAdvancedSave(payload: unknown): Promise<void> {
  const current = network.value;
  if (!current || busy.value || snapshotError.value) { status.value = '网络或日期尚未就绪，乘车记录未保存'; return; }
  if (!workspaceOpen.value) { status.value = `${inCloud.value ? '云端' : '本地'}工作区尚未就绪，乘车记录未保存`; return; }
  const savedDate = isAdvancedRecordInput(payload) ? payload.occurredOn : onDate.value;
  advancedError.value = rideDateError(savedDate, rideDateMax.value);
  if (advancedError.value) return;
  busy.value = true;
  vehicleFeedback.value = null;
  savedVehicleOnPrompt = false;
  try {
    // 会话层注入 id 与当前快照；写入成功后立即重算，让乘车记录统计与总体并集一起刷新。
    const result = await runAdvancedSave({
      addAdvancedRecord: record => workspace!.writeAdvanced(record),
      recalculate: () => workspace!.calculate(current, onDate.value),
    }, payload, current);
    status.value = result.message;
    if (result.saved && result.recordId) {
      advancedSaved.value = {
        recordId: result.recordId,
        occurredOn: savedDate,
        message: result.recalculated
          ? '本次乘车已保存。' : '本次乘车已保存；统计暂未更新，请在「统计」页查看并重试。',
      };
    } else advancedError.value = result.message;
  } finally {
    busy.value = false;
  }
}
function restartAdvanced(): void {
  advancedSaved.value = null; advancedError.value = ''; vehicleFeedback.value = null; savedVehicleOnPrompt = false;
}
onMounted(() => { document.title = '乘车记录 · RailrecoChina'; void load(); });
onUnmounted(() => { disposed = true; ++requestId; active?.abort(); clearTimeout(activeTimer); invalidate(); loader?.dispose(); workspace?.dispose(); });
</script>
<template>
  <a class="skip-link" href="#content">跳至主要内容</a>
  <div class="app-chrome">
    <header class="masthead">
      <a class="wordmark" href="./"><span class="mark">R</span> RailrecoChina<span class="sr-only"> 首页</span></a>
      <span class="source-badge" :class="{ simulated: overview?.sourceKind === 'simulated' }"
        role="status" aria-live="polite">{{ sourceBadge }}</span>
      <button v-if="cloud.enabled" type="button" class="cloud-entry" @click="openView('backup')">{{ inCloud ? '云端账号' : '本机保存' }}</button>
      <span class="phase">线网 · 内部测试</span>
    </header>
    <nav v-if="state.kind === 'ready'" class="views" aria-label="功能视图">
      <div role="tablist" aria-label="功能视图" @keydown="onTabKey">
        <button v-for="entry in availability" :key="entry.id" type="button" role="tab"
          :id="`tab-${entry.id}`" :aria-selected="view === entry.id" :aria-controls="view === entry.id ? `panel-${entry.id}` : undefined"
          :tabindex="view === entry.id ? 0 : -1" :aria-disabled="entry.enabled ? undefined : 'true'"
          :title="entry.enabled ? undefined : entry.reason" @click="openView(entry.id)">{{ entry.label }}</button>
      </div>
    </nav>
  </div>
  <main id="content" tabindex="-1" :aria-busy="busy || state.kind === 'loading' ? 'true' : 'false'">
    <header class="page-head">
      <p class="eyebrow">{{ inCloud ? '云端线网 · 完乘记录' : '本地线网 · 完乘记录' }}</p>
      <h1 id="page-title">{{ page.title }}</h1>
      <p class="page-lead">{{ inCloud ? page.lead.replace('本机', '云端') : page.lead }}</p>
    </header>
    <p class="sr-only" role="status" aria-live="polite">{{ status }}</p>
    <OverviewPanel ref="feedback" :loading="state.kind === 'loading'" :overview="overview" :error="error" :notice="notice" @reload="load(true)" />
    <p v-if="session.phase === 'opening'" class="app-status" role="status">正在打开{{ inCloud ? '云端' : '本地' }}工作区…</p>
    <!-- 失败横幅按实际操作说话：文案与按钮都来自 failure，不再一律念「记录未保存」+「重新打开工作区」。 -->
    <div v-if="failure" class="app-error" role="alert">{{ failure.message }} <button v-if="failureAction" type="button" class="small" @click="failureAction.run()">{{ failureAction.label }}</button></div>
    <!-- 待重试的保存载荷在自己的生命周期里：工作区横幅被后续成功操作清空后，入口仍然在。 -->
    <div v-if="unsavedNotice" class="app-error" role="alert">{{ unsavedNotice.message }} <button type="button" class="small" @click="unsavedNotice.run()">重试保存</button></div>
    <p v-if="snapshotError === loadingDate" role="status">{{ loadingDate }}</p>
    <p v-else-if="snapshotError" class="app-error" role="alert">{{ snapshotError }}
      <button v-if="loader?.ensureDate" type="button" @click="selectDate(true)">重试读取线网</button></p>
    <div v-if="state.kind === 'ready'" :id="`panel-${view}`" role="tabpanel" :aria-labelledby="`tab-${view}`">
      <div v-if="view === 'records' || view === 'advanced'" class="page-toolbar">
        <label class="date-field" :for="`${view}-page-date`">乘车日期
          <DateField :id="`${view}-page-date`" :value="bounds.onDate" :min="bounds.min" :max="rideDateMax"
            :disabled="busy" @change="setDate" />
        </label>
        <span class="date-range" aria-live="polite">{{ bounds.min }} 至 {{ rideDateMax }} · 按上海时间最晚可选明天，且不超过快照覆盖范围</span>
      </div>
    <template v-if="view === 'records' && network">
      <p class="note" role="status">补录只记起终点与物理线路，不参与车站乘降统计；想完整记录一次乘车（含接续与车辆）请用「乘车记录」。</p>
      <RecordRouteSelector v-model="trip" :network="network" :on-date="onDate" :completion="routeCompletion"
        :available="!snapshotError" :disabled="busy || !!snapshotError" :message="tripMessage"
        :can-recalculate="workspaceOpen && !snapshotError"
        @recalculate="recalculate" />
      <RecordsPanel v-if="tripView" :network="network" :view="tripView" :facts="session.snapshot?.facts ?? { basic: [], advanced: [] }"
        :reviewed="reviewedFor(network.snapshotId)" :busy="busy || !!snapshotError" :saved-record-id="savedRecordId" :last-save="lastSave"
        :alert="basicDateError ? { message: basicDateError, retryable: false }
          : failure?.operation === 'save-basic' ? { message: failure.message, retryable: failure.retryable, action: 'save' } : null"
        @add="!basicDateError && addRecord($event)" @retry-calculation="recalculate" />
    </template>
    <template v-else-if="view === 'saved' && network">
      <SavedRecordsPanel :network="network" :facts="session.snapshot?.facts ?? { basic: [], advanced: [] }"
        :busy="busy" :in-cloud="inCloud" :edit-feedback="editFeedback" @remove="removeRecord" @edit="editRecord" />
    </template>
    <template v-else-if="view === 'stats'">
      <StatsPanel :data="statsData" :dimensions="statsDimensions" :calculation="calculation" :city-names="cityNames" :busy="busy || !!snapshotError"
        :on-date="bounds.onDate" :min-date="bounds.min" :max-date="bounds.max" :scope="statsScope" :station-total="overview?.stationCount ?? null"
        @update:scope="statsScope = $event" @recalculate="recalculate" @change-date="setDate" />
      <SnapshotSummary v-if="overview" :overview="overview" :coverage="envelopeCoverage" />
    </template>
    <template v-else-if="view === 'map' && network">
      <p v-if="geometry.phase.value === 'loading'" role="status">正在读取线路真实走向…</p>
      <p v-if="geometry.phase.value === 'error'" class="app-error" role="alert">{{ geometry.error.value }} <button type="button" @click="geometry.load">重试读取线路走向</button></p>
      <CompletionMapPanel :network="network" :on-date="pageDates.map" :min-date="bounds.min" :max-date="bounds.max"
        :busy="busy || !!snapshotError" :derived="session.snapshot?.derived ?? null" :calculation="calculation"
        :section-geometry="activeSectionGeometry" :city-names="cityNames" :source-kind="network.sourceKind"
        :attribution="network.attribution" :snapshot-error="snapshotError" @change-date="setDate" @recalculate="recalculate" />
    </template>
    <template v-else-if="view === 'backup'">
      <CloudAccountPanel v-if="cloud.enabled" :mode="cloud.mode.value" :account="cloud.account.value"
        :expires-at="cloud.expiresAt.value" :busy="cloud.busy.value || data.state.busy || busy"
        :status-message="cloud.statusMessage.value" :error-message="cloud.errorMessage.value"
        @register="cloud.register($event.email, $event.registrationCode)" @send-login-code="cloud.sendLoginCode"
        @login="cloud.login($event.email, $event.code)" @logout="cloud.logout" @switch-mode="cloud.switchMode"
        @send-email-change="cloud.sendEmailChange" @confirm-email-change="cloud.confirmEmailChange($event.oldCode, $event.newCode)" />
      <CloudDataActions v-if="inCloud" v-bind="data.state" :existing-count="recordCount" :today="pageDates.backup"
        :busy="data.state.busy || busy || cloud.busy.value || !workspaceOpen" v-on="data.actions" />
      <BackupPanel v-else :state="backup" :exporting="busy" :today="pageDates.backup"
        @export="exportBackup" @import-file="inspectImport" @confirm="confirmImport" @cancel="cancelImport"
        @reset="dispatchBackup({ type: 'reset' })" />
    </template>
    <template v-else-if="view === 'advanced'">
      <AdvancedPanel v-if="network" :network="network" :on-date="onDate"
        :services="advancedServices" :pending="advancedPending" :saved="advancedSaved" :save-error="advancedError" :vehicle-feedback="vehicleFeedback"
        :disabled="busy || !workspaceOpen || !!snapshotError"
        :through-service-pairs="throughServicePairs"
        :through-pair-note="throughPairNote"
        @start="status = '已开始乘车行程'" @continue="status = '已继续乘车行程'" @rollback="status = '已回退上一条径路'"
        @save="onAdvancedSave" @delete="removeRecord($event.layer, $event.recordId)" @vehicle="saveVehicle"
        @restart="restartAdvanced" />
      <p v-else class="note" role="status">请先加载数据，再进入「乘车记录」页。</p>
    </template>
    </div>
  </main>
  <AppFooter
    :attribution-prefix="attributionPrefix"
    :copyright-url="COPYRIGHT_URL"
    :coordinate-table-href="coordinateTableHref"
    :section-geometry-table-href="sectionGeometryTableHref"
    :snapshot-id="overview ? overview.snapshotId : null"
    :page-title="page.title"
    :feedback-error-code="feedbackErrorCode"
  />
</template>
