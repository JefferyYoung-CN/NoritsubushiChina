<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { CompletionResult } from '../../../../packages/application/completion.mjs';
import type { CalculationView } from '../stats/calculation';
import DateField from '../components/DateField.vue';
import TransitMap from './TransitMap.vue';
import type { StationVisibility } from './station-density';
import { buildCompletionMapData, type CompletionMapScope } from './completion-map-model';
import { exportCompletionMapPng, MAP_EXPORT_PRESETS, type ExportMapPngInput, type MapExportPresetId } from './export-map-png';

type ExportMapPngResult = Awaited<ReturnType<typeof exportCompletionMapPng>>;
const props = defineProps<{
  network: TransitNetwork;
  onDate: string; minDate: string; maxDate: string; busy: boolean;
  derived: CompletionResult | null; calculation: CalculationView;
  sectionGeometry?: ReadonlyMap<string, readonly (readonly [number, number])[]> | null;
  cityNames: ReadonlyMap<string, string>; sourceKind: string; attribution: string;
  snapshotError?: string | null;
  exportPng?: (input: ExportMapPngInput) => Promise<ExportMapPngResult>;
}>();
const emit = defineEmits<{ changeDate: [date: string]; recalculate: [] }>();
const scope = reactive<{ -readonly [K in keyof CompletionMapScope]: CompletionMapScope[K] }>({
  layer: 'overall', cityId: null, mode: 'all', includeRetired: true,
});
const completionReady = computed(() => !props.snapshotError && props.calculation.kind === 'ready' && props.derived !== null);
const data = computed(() => buildCompletionMapData({ ...props, scope, completionReady: completionReady.value }));
const cityId = computed({
  get: () => data.value.cityId,
  set: (id: string) => { scope.cityId = id; },
});
// 缩小或平移到拥挤区域时只收起图层，保留用户在本次浏览中的选择。
const wantsStations = ref(false);
const stationVisibility = ref<StationVisibility>({ viewport: 'empty', fullMapClear: false });
const showStations = computed({
  get: () => wantsStations.value && stationVisibility.value.viewport === 'clear',
  set: (checked: boolean) => { wantsStations.value = checked; },
});
const selectedStationId = ref<string | null>(null);
const selectedStation = computed(() => showStations.value
  ? data.value.stations.find(station => station.id === selectedStationId.value) : undefined);
watch(showStations, visible => { if (!visible) selectedStationId.value = null; });
const firstCompletedOn = computed(() => selectedStation.value?.completion === 'visited'
  ? props.derived?.stations.find(row => row.stationId === selectedStationId.value)?.firstCompletedOn : undefined);
watch(() => data.value.modeOptions, options => {
  if (scope.mode !== 'all' && !options.some(row => row.id === scope.mode)) scope.mode = 'all';
});
const km = (metres: number) => (metres / 1000).toFixed(1);
const stationPercent = computed(() => data.value.summary.totalStations > 0
  ? (data.value.summary.visitedStations / data.value.summary.totalStations * 100).toFixed(1) : null);
const layerNames = { overall: '总体', advanced: '仅乘车记录', basic: '仅补录' };
const notice = computed(() => props.snapshotError || (props.calculation.kind === 'ready'
  ? '统计未就绪，请重新计算。' : props.calculation.message || '统计未就绪，请重新计算。'));
const preset = ref<MapExportPresetId>('standard');
const exporting = ref(false);
const exportError = ref('');
const previewUrl = ref('');
const filename = ref('');
let disposed = false;
const exportDisabledReason = computed(() => !completionReady.value ? '统计未就绪，请完成计算后导出。'
  : data.value.sections.length === 0 ? '当前筛选范围没有可导出的区间，请调整筛选。' : '');
function closePreview() {
  if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
  previewUrl.value = '';
  filename.value = '';
}
async function exportPoster() {
  if (exporting.value || exportDisabledReason.value) return;
  exporting.value = true;
  exportError.value = '';
  closePreview();
  try {
    const result = await (props.exportPng ?? exportCompletionMapPng)({
      network: props.network, onDate: props.onDate,
      showStations: wantsStations.value && stationVisibility.value.fullMapClear,
      scopeLabel: [layerNames[scope.layer], data.value.cityOptions.find(row => row.id === cityId.value)?.name ?? '全部城市',
        data.value.modeOptions.find(row => row.id === scope.mode)?.name ?? '全部制式'].join(' · '),
      includeRetired: scope.includeRetired, stations: data.value.stations, sections: data.value.sections,
      sectionGeometry: props.sectionGeometry, summary: data.value.summary, preset: preset.value,
      sourceKind: props.sourceKind, attribution: props.attribution, snapshotId: props.network.snapshotId,
    });
    if (disposed) return;
    previewUrl.value = URL.createObjectURL(result.blob);
    filename.value = result.filename;
  } catch (error) {
    if (!disposed) exportError.value = error instanceof Error ? error.message : '地图图片生成失败，请重试。';
  } finally { exporting.value = false; }
}
onUnmounted(() => { disposed = true; closePreview(); });
</script>

<template>
  <section class="completion-map-panel" aria-label="完乘地图">
    <div class="map-filters" role="group" aria-label="地图筛选">
      <label class="filter-field" for="map-page-date"><span>地图日期</span>
        <DateField id="map-page-date" :value="onDate" :min="minDate" :max="maxDate" :disabled="busy"
          @change="emit('changeDate', $event)" />
      </label>
      <label class="filter-field" for="map-layer"><span>完乘口径</span>
        <select id="map-layer" v-model="scope.layer">
          <option v-for="(label, value) in layerNames" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label class="filter-field" for="map-city"><span>地图范围</span>
        <select id="map-city" v-model="cityId">
          <option value="all">全部城市</option>
          <option v-for="city in data.cityOptions" :key="city.id" :value="city.id">{{ city.name }}</option>
        </select>
      </label>
      <label class="filter-field" for="map-mode"><span>制式</span>
        <select id="map-mode" v-model="scope.mode">
          <option value="all">全部制式</option>
          <option v-for="mode in data.modeOptions" :key="mode.id" :value="mode.id">{{ mode.name }}</option>
        </select>
      </label>
      <label class="filter-check" for="map-retired">
        <input id="map-retired" v-model="scope.includeRetired" type="checkbox" />
        <span>包含废线</span>
      </label>
      <div class="station-toggle">
        <small v-if="stationVisibility.viewport !== 'clear'" id="map-stations-hint">
          {{ stationVisibility.viewport === 'crowded' ? '放大地图后可显示车站' : '当前视野内无车站' }}
        </small>
        <label class="filter-check" for="map-stations">
          <input id="map-stations" v-model="showStations" type="checkbox" :disabled="stationVisibility.viewport !== 'clear'"
            :aria-describedby="stationVisibility.viewport !== 'clear' ? 'map-stations-hint' : undefined" />
          <span>显示车站</span>
        </label>
      </div>
    </div>

    <div v-if="!completionReady" class="map-banner" :class="{ 'is-error': !!(snapshotError || calculation.kind === 'failed') }"
      :role="snapshotError || calculation.kind === 'failed' ? 'alert' : 'status'">
      <span>{{ notice }}</span>
      <button v-if="calculation.retryable" type="button" class="primary small" :disabled="busy" @click="emit('recalculate')">重新计算</button>
    </div>

    <dl class="map-summary" aria-label="当前范围摘要">
      <div class="summary-tile summary-tile--brand">
        <dt>已乘里程 / 总里程</dt>
        <dd>{{ completionReady ? km(data.summary.completedLengthMetres) : '—' }} / {{ km(data.summary.totalLengthMetres) }} km
          （{{ completionReady ? data.summary.mileagePercent?.toFixed(1) ?? '—' : '—' }}%）</dd>
      </div>
      <div class="summary-tile">
        <dt>已乘区间 / 总区间</dt>
        <dd>{{ completionReady ? data.summary.completedSections : '—' }} / {{ data.summary.totalSections }}</dd>
      </div>
      <div class="summary-tile">
        <dt>已乘降车站 / 总车站</dt>
        <dd v-if="!completionReady">—</dd>
        <dd v-else-if="data.summary.stationCompletionApplicable">
          {{ data.summary.visitedStations }} / {{ data.summary.totalStations }}（{{ stationPercent === null ? '—' : stationPercent + '%' }}）
        </dd>
        <dd v-else>—（补录不计完站）</dd>
      </div>
    </dl>

    <TransitMap :network="network" :on-date="onDate" :stations="data.stations" :sections="data.sections"
      :section-geometry="sectionGeometry" :include-retired="scope.includeRetired" :show-stations="showStations"
      :show-completion-legend="completionReady"
      :show-station-completion-legend="showStations && completionReady && data.summary.stationCompletionApplicable"
      :selected-station-id="selectedStationId" @select="selectedStationId = $event"
      @station-visibility="stationVisibility = $event" @selection-hidden="selectedStationId = null"
      :source-kind="sourceKind" :width="1120" :height="680" />

    <div v-if="selectedStation" class="map-station-detail" role="status">
      <strong>{{ selectedStation.name }}</strong>
      <span v-if="!data.summary.stationCompletionApplicable">补录不计完站</span>
      <span v-else-if="!completionReady">统计未就绪</span>
      <template v-else-if="selectedStation.completion === 'visited'">
        <span>已乘降</span>
        <span>首次乘降日期 <time :datetime="firstCompletedOn">{{ firstCompletedOn }}</time></span>
      </template>
      <span v-else>未乘降</span>
      <button type="button" class="small" aria-label="关闭车站详情" @click="selectedStationId = null">关闭</button>
    </div>

    <section aria-label="导出完乘地图海报" class="map-export">
      <div class="map-export__head">
        <h3>导出 PNG 完乘地图海报</h3>
        <p id="map-export-status" class="map-export__status" role="status">{{ exporting ? '正在生成图片…' : exportDisabledReason }}</p>
      </div>
      <div class="map-export__controls">
        <label class="filter-field" for="map-export-preset"><span>画幅预设</span>
          <select id="map-export-preset" v-model="preset" :disabled="exporting">
            <option v-for="item in MAP_EXPORT_PRESETS" :key="item.id" :value="item.id">{{ item.label }}</option>
          </select>
        </label>
        <button class="map-export-button primary" type="button" :disabled="exporting || !!exportDisabledReason" aria-describedby="map-export-status" @click="exportPoster">
          {{ exporting ? '正在生成图片…' : '导出完乘地图（PNG）' }}
        </button>
      </div>
      <div v-if="exportError" class="map-export__error" role="alert">
        <span>{{ exportError }}</span>
        <button type="button" class="small" :disabled="exporting || !!exportDisabledReason" @click="exportPoster">重试导出</button>
      </div>
      <div v-if="previewUrl" class="map-preview">
        <img :src="previewUrl" alt="已生成的完乘地图海报预览" />
        <div class="map-preview__actions">
          <a class="download-link" :href="previewUrl" :download="filename">下载 PNG 图片</a>
          <button type="button" class="small" @click="closePreview">关闭预览</button>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.completion-map-panel { display: grid; gap: 1rem; min-width: 0; }

/* 统一筛选栏：彻底替换错位复选框与杂乱间距 */
.map-filters {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10.5rem, 1fr));
  align-items: end;
  gap: .75rem .9rem;
  padding: .9rem 1rem;
  background: var(--surface-2);
  border: 1px solid var(--line);
  border-radius: var(--radius-2);
}
.filter-field { display: grid; gap: .3rem; font-size: .84rem; font-weight: 600; color: var(--ink-2); min-width: 0; }
.filter-field select, .filter-field :deep(input) { width: 100%; min-width: 0; min-height: 42px; padding: 0 .65rem; }
.filter-field select { padding-right: 2.2rem; }
.filter-check {
  display: inline-flex; align-items: center; gap: .45rem;
  min-height: 42px; padding: 0 .85rem; width: fit-content;
  background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1);
  font-size: .88rem; font-weight: 550; color: var(--ink); cursor: pointer; white-space: nowrap;
}
.filter-check input { width: 1rem; height: 1rem; margin: 0; flex: none; }
.station-toggle { display: grid; gap: .25rem; }
.station-toggle small, .station-toggle label:has(:disabled) { color: var(--ink-3); }
.station-toggle label:has(:disabled) { cursor: not-allowed; background: var(--surface-2); }
.map-station-detail {
  display: flex; align-items: center; flex-wrap: wrap; gap: .4rem .9rem;
  padding: .65rem .95rem; background: var(--surface-2); border: 1px solid var(--line);
  border-radius: var(--radius-2); font-size: .9rem;
}
.map-station-detail button { margin-left: auto; }

.map-banner {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .6rem 1rem;
  padding: .65rem .95rem; border-radius: var(--radius-1);
  background: var(--info-soft); border: 1px solid var(--info-border); color: var(--info-ink); font-size: .88rem;
}
.map-banner.is-error { background: var(--warn-soft); border-color: var(--warn-border); color: var(--warn-ink); }

.map-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr)); gap: .75rem; margin: 0; }
.summary-tile {
  padding: .85rem 1rem;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-2);
}
.summary-tile--brand { background: var(--brand-tint); border-color: var(--brand-border); }
.summary-tile dt { font-size: .78rem; font-weight: 600; color: var(--ink-3); }
.summary-tile dd {
  margin: .3rem 0 0; font-size: 1.08rem; font-weight: 700;
  color: var(--ink); font-variant-numeric: tabular-nums;
}
.summary-tile--brand dd { color: var(--brand); }

/* 海报导出卡片 */
.map-export {
  display: grid; gap: .85rem; padding: 1.1rem 1.25rem;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-2);
}
.map-export__head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem 1rem; }
.map-export__head h3 { margin: 0; font-size: .98rem; }
.map-export__status { margin: 0; font-size: .82rem; color: var(--ink-3); }
.map-export__status:empty { display: none; }
.map-export__controls {
  display: flex; flex-wrap: wrap; align-items: end; gap: .75rem 1rem;
}
.map-export__controls .filter-field { flex: 1 1 16rem; max-width: 24rem; }
.map-export__error {
  display: flex; flex-wrap: wrap; align-items: center; gap: .6rem;
  padding: .6rem .85rem; background: var(--danger-soft); border: 1px solid var(--danger-border);
  border-radius: var(--radius-1); color: var(--danger); font-size: .86rem;
}
.map-preview {
  display: grid; gap: .75rem; padding: .9rem;
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-1);
}
.map-preview img { display: block; max-width: 100%; height: auto; border-radius: 6px; border: 1px solid var(--line); }
.map-preview__actions { display: flex; flex-wrap: wrap; align-items: center; gap: .85rem; }
.download-link {
  display: inline-flex; align-items: center; min-height: 36px; padding: .35rem .9rem;
  background: var(--brand); color: #fff; border-radius: var(--radius-1);
  text-decoration: none; font-size: .86rem; font-weight: 600;
}
.download-link:hover { background: var(--brand-hover); color: #fff; }
</style>
