<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, watch } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { CompletionResult } from '../../../../packages/application/completion.mjs';
import type { CalculationView } from '../stats/calculation';
import DateField from '../components/DateField.vue';
import TransitMap from './TransitMap.vue';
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
  layer: 'overall', cityId: 'all', lineId: 'all', includeRetired: true,
});
const completionReady = computed(() => !props.snapshotError && props.calculation.kind === 'ready' && props.derived !== null);
const data = computed(() => buildCompletionMapData({ ...props, scope, completionReady: completionReady.value }));
watch(() => data.value.lineOptions, options => {
  if (scope.lineId !== 'all' && !options.some(row => row.id === scope.lineId)) scope.lineId = 'all';
});
const km = (metres: number) => (metres / 1000).toFixed(1);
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
      network: props.network, onDate: props.onDate, showStations: false,
      scopeLabel: [layerNames[scope.layer], data.value.cityOptions.find(row => row.id === scope.cityId)?.name ?? '全部城市',
        data.value.lineOptions.find(row => row.id === scope.lineId)?.name ?? '全部线路'].join(' · '),
      includeRetired: scope.includeRetired, stations: data.value.stations, sections: data.value.sections,
      sectionGeometry: props.sectionGeometry, summary: data.value.summary, preset: preset.value,
      sourceKind: props.sourceKind, attribution: props.attribution, snapshotId: props.network.snapshotId,
    });
    // 导出无法取消；卸载后的结果不再创建 URL，避免失去释放入口。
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
      <label for="map-page-date">地图日期
        <DateField id="map-page-date" :value="onDate" :min="minDate" :max="maxDate" :disabled="busy"
          @change="emit('changeDate', $event)" />
      </label>
      <label for="map-layer">完乘口径
        <select id="map-layer" v-model="scope.layer">
          <option v-for="(label, value) in layerNames" :key="value" :value="value">{{ label }}</option>
        </select>
      </label>
      <label for="map-city">城市
        <select id="map-city" v-model="scope.cityId">
          <option value="all">全部城市</option>
          <option v-for="city in data.cityOptions" :key="city.id" :value="city.id">{{ city.name }}</option>
        </select>
      </label>
      <label for="map-line">线路
        <select id="map-line" v-model="scope.lineId">
          <option value="all">全部线路</option>
          <option v-for="line in data.lineOptions" :key="line.id" :value="line.id">{{ line.name }}</option>
        </select>
      </label>
      <label><input id="map-retired" v-model="scope.includeRetired" type="checkbox" />包含废线</label>
    </div>
    <div v-if="!completionReady" :role="snapshotError || calculation.kind === 'failed' ? 'alert' : 'status'">
      {{ notice }}
      <button v-if="calculation.retryable" type="button" :disabled="busy" @click="emit('recalculate')">重新计算</button>
    </div>
    <dl class="map-summary" aria-label="当前范围摘要">
      <div><dt>已乘里程 / 总里程</dt><dd>{{ completionReady ? km(data.summary.completedLengthMetres) : '—' }} / {{ km(data.summary.totalLengthMetres) }} km
        （{{ completionReady ? data.summary.mileagePercent?.toFixed(1) ?? '—' : '—' }}%）</dd></div>
      <div><dt>已乘区间 / 总区间</dt><dd>{{ completionReady ? data.summary.completedSections : '—' }} / {{ data.summary.totalSections }}</dd></div>
      <div><dt>真实线形覆盖段数</dt><dd>{{ data.summary.trackSectionCount }} / {{ data.summary.totalSections }}</dd></div>
    </dl>
    <TransitMap :network="network" :on-date="onDate" :stations="data.stations" :sections="data.sections"
      :section-geometry="sectionGeometry" :include-retired="scope.includeRetired" :show-stations="false"
      :show-completion-legend="completionReady"
      :source-kind="sourceKind" :width="960" :height="640" />
    <section aria-label="导出完乘地图海报" class="map-export">
      <h3>导出 PNG 完乘地图海报</h3>
      <label for="map-export-preset">画幅预设
        <select id="map-export-preset" v-model="preset" :disabled="exporting">
          <option v-for="item in MAP_EXPORT_PRESETS" :key="item.id" :value="item.id">{{ item.label }}</option>
        </select>
      </label>
      <button class="map-export-button" type="button" :disabled="exporting || !!exportDisabledReason" aria-describedby="map-export-status" @click="exportPoster">
        {{ exporting ? '正在生成图片…' : '导出完乘地图（PNG）' }}
      </button>
      <p id="map-export-status" role="status">{{ exporting ? '正在生成图片…' : exportDisabledReason }}</p>
      <div v-if="exportError" role="alert">{{ exportError }}
        <button type="button" :disabled="exporting || !!exportDisabledReason" @click="exportPoster">重试导出</button>
      </div>
      <div v-if="previewUrl" class="map-preview">
        <p role="status">图片已生成，可以下载。</p>
        <img :src="previewUrl" alt="已生成的完乘地图海报预览" />
        <a :href="previewUrl" :download="filename">下载 PNG 图片</a>
        <button type="button" @click="closePreview">关闭预览</button>
      </div>
    </section>
  </section>
</template>

<style scoped>
.completion-map-panel { display: grid; gap: 1rem; min-width: 0; }
.map-filters { display: flex; flex-wrap: wrap; align-items: end; gap: .75rem; }
.map-filters label, .map-export label { display: grid; gap: .25rem; }
.map-summary { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: .75rem; margin: 0; }
.map-summary > div, .map-export { padding: .8rem; border: 1px solid #cbd5e1; border-radius: .5rem; }
.map-summary dd { margin: .4rem 0 0; font-weight: 600; }
.map-export { display: grid; gap: .75rem; }
.map-preview img { display: block; max-width: 100%; height: auto; }
.map-preview a { margin-right: 1rem; }
</style>
