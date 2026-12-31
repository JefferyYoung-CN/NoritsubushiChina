<script setup lang="ts">
/**
 * 统计面板：方案 B 顶部圆环完乘总览 + 方案 A 清晰维度筛选与对比表。
 * 数值全部来自统计模块，组件只做格式化与可视化比率换算，不重算口径。
 */
import SearchSelect from '../components/SearchSelect.vue';
import DateField from '../components/DateField.vue';
import StatsRingGauge from './StatsRingGauge.vue';
import RideStatsView from './RideStatsView.vue';
import type { RecordSummaryInput } from '../records/record-commands';
import { computed, ref, watch } from 'vue';
import type { CalculationView } from './calculation';
import { canRecalculate } from './calculation';
import {
  allCityOptions,
  formatStations,
  statisticsRows,
  statisticsTotals,
  type StatSummary,
  type StatisticsBasis,
  type DimensionStatistics,
  type StatisticsData,
  type StatisticsDimension,
  type StatisticsScope,
} from './statistics';

const props = withDefaults(defineProps<{
  data: StatisticsData | null;
  calculation: CalculationView;
  cityNames: ReadonlyMap<string, string>;
  busy?: boolean;
  onDate?: string;
  minDate?: string;
  maxDate?: string;
  scope?: StatisticsScope;
  dimensions?: DimensionStatistics | null;
  stationTotal?: number | null;
  advancedRecords?: readonly RecordSummaryInput[];
}>(), { advancedRecords: () => [] });
const emit = defineEmits<{ recalculate: []; 'change-date': [onDate: string]; 'update:scope': [scope: StatisticsScope] }>();
const activeTab = ref<'completion' | 'ride'>('completion');
const rideOpened = ref(false);
const completionTab = ref<HTMLButtonElement | null>(null);
const rideTab = ref<HTMLButtonElement | null>(null);

function selectTab(tab: 'completion' | 'ride'): void {
  activeTab.value = tab;
  if (tab === 'ride') rideOpened.value = true;
}

function onTabKeydown(event: KeyboardEvent): void {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 'completion' : event.key === 'End' ? 'ride'
    : activeTab.value === 'completion' ? 'ride' : 'completion';
  selectTab(next);
  (next === 'completion' ? completionTab.value : rideTab.value)?.focus();
}

const dimensionOptions = [
  { id: 'area', label: '城市' },
  { id: 'operators', label: '运营商' },
  { id: 'physicalLines', label: '物理线路' },
  { id: 'lines', label: '运营线路' },
];
const basis = ref<StatisticsBasis>(props.scope?.basis ?? 'mileage');
const area = ref<string>(props.scope?.area ?? 'all');
const dimension = ref<StatisticsDimension>(props.scope?.dimension ?? 'area');
const includeRetired = ref(props.scope?.includeRetired ?? true);
const onDate = ref(props.onDate ?? props.data?.onDate ?? '');

function changeDate(next: string): void {
  onDate.value = next;
  emit('change-date', next);
}
const currentScope = computed<StatisticsScope>(() => ({
  basis: basis.value, area: area.value, includeRetired: includeRetired.value, dimension: dimension.value,
}));
watch(currentScope, scope => emit('update:scope', scope));
watch(() => props.onDate ?? props.data?.onDate, date => { onDate.value = date ?? ''; });

const rows = computed(() =>
  props.data ? statisticsRows(props.data, currentScope.value, props.cityNames, props.dimensions) : [],
);
const totals = computed(() => (props.data && rows.value.length ? statisticsTotals(props.data, currentScope.value) : []));
const cities = computed(() => (props.data ? allCityOptions(props.data, props.cityNames) : []));
const retryable = computed(() => canRecalculate(props.calculation));
const totalsDescribedBy = computed(() => totals.value.map((_, index) => `stats-total-${index}`).join(' '));
const calc = ref<HTMLElement | null>(null);

watch(() => props.calculation.kind, kind => {
  if (kind === 'failed' && activeTab.value === 'completion') calc.value?.focus();
}, { flush: 'post' });

function summaryPercent(summary: StatSummary, currentBasis: StatisticsBasis): number | null {
  if (currentBasis === 'mileage') {
    if (summary.denominator.noMileageLabel || summary.denominator.statisticsBasis === 'sections') return null;
    const den = summary.denominator.lengthMetres;
    const com = summary.completed.lengthMetres;
    if (den === null || com === null || den <= 0) return den === 0 ? 0 : null;
    return (com / den) * 100;
  }
  const den = summary.denominator.sectionCount;
  return den > 0 ? (summary.completed.sectionCount / den) * 100 : 0;
}

const totalPercents = computed<Readonly<Record<string, number | null>>>(() => {
  if (!props.data) return {} as Readonly<Record<string, number | null>>;
  return {
    'total:normal': summaryPercent(props.data.normal, basis.value),
    'total:retired': summaryPercent(props.data.retired, basis.value),
  };
});

/** 伴生第三枚圆环：展示全网已乘坐车站进度（每站只归属单一城市，累加即去重总数）。 */
const stationRing = computed(() => {
  if (!props.data || !totals.value.length || !props.stationTotal || props.stationTotal <= 0) return null;
  const visited = props.data.cities.reduce((sum, city) => sum + city.completedStationCount, 0);
  return {
    visited,
    total: props.stationTotal,
    percent: (visited / props.stationTotal) * 100,
  };
});

/** 从已格式化文本安全提取比率供表格迷你进度条使用（纯视觉装饰）。 */
function parseRowPercent(completed: string, denominator: string): number | null {
  const c = Number.parseFloat(completed);
  const d = Number.parseFloat(denominator);
  if (!Number.isFinite(c) || !Number.isFinite(d) || d <= 0) return null;
  return Math.max(0, Math.min(100, (c / d) * 100));
}
</script>

<template>
  <section class="stats" :aria-labelledby="activeTab === 'completion' ? 'stats-title' : 'ride-stats-title'">
    <div class="stats-tabs" role="tablist" aria-label="统计类型" @keydown="onTabKeydown">
      <button id="stats-completion-tab" ref="completionTab" type="button" role="tab"
        :aria-selected="activeTab === 'completion'" :tabindex="activeTab === 'completion' ? 0 : -1"
        aria-controls="stats-completion-panel" @click="selectTab('completion')">完乘统计</button>
      <button id="stats-ride-tab" ref="rideTab" type="button" role="tab"
        :aria-selected="activeTab === 'ride'" :tabindex="activeTab === 'ride' ? 0 : -1"
        aria-controls="stats-ride-panel" @click="selectTab('ride')">乘车统计</button>
    </div>
    <div v-show="activeTab === 'completion'" id="stats-completion-panel" class="completion-panel"
      role="tabpanel" aria-labelledby="stats-completion-tab">
    <div class="section-head">
      <h2 id="stats-title">完成度统计</h2>
    </div>

    <div v-if="calculation.message || calculation.retryable" class="calc-bar" :class="`calc-bar--${calculation.kind}`">
      <p v-if="calculation.message" id="stats-calc" ref="calc" class="calc" :class="calculation.kind" role="status" aria-live="polite" tabindex="-1">
        {{ calculation.message }}
        <span v-if="calculation.showsOldResult" class="old" aria-hidden="true">旧结果</span>
      </p>
      <button v-if="retryable" type="button" class="small"
        :class="{ primary: calculation.kind !== 'ready' }" :disabled="busy" @click="emit('recalculate')">
        {{ calculation.kind === 'failed' ? '重试统计' : '重新计算' }}
      </button>
    </div>

    <!-- 方案 B 圆环完乘总览：合计整组保持单个 Tab 停留点与完整 ARIA 描述 -->
    <div v-if="totals.length" class="stats-rings" :class="{ 'has-station-ring': !!stationRing }">
      <div class="totals" role="group" tabindex="0" aria-label="统计合计" :aria-describedby="totalsDescribedBy">
        <span v-for="(total, index) in totals" :id="`stats-total-${index}`" :key="total.id" class="total">
          <StatsRingGauge
            :percent="totalPercents[total.id] ?? null"
            :tone="total.retired ? 'muted' : 'brand'"
          />
          <span class="total__body">
            <span class="total__label">{{ total.label }}</span>
            <span class="total__value">{{ total.completed }} / {{ total.denominator }}</span>
            <small v-if="total.note">{{ total.note }}</small>
          </span>
        </span>
      </div>

      <div v-if="stationRing" class="ring-extra" aria-label="全网已乘坐车站概览">
        <StatsRingGauge :percent="stationRing.percent" tone="teal" />
        <div class="total__body">
          <span class="total__label">全网已乘坐车站</span>
          <span class="total__value">{{ formatStations(stationRing.visited) }} / {{ formatStations(stationRing.total) }}</span>
        </div>
      </div>
    </div>

    <div class="controls">
      <SearchSelect id="stats-dimension" label="统计维度" placeholder="请选择统计维度" :model-value="dimension" :options="dimensionOptions"
        :disabled="busy" :clearable="false" @update:model-value="dimension = $event as StatisticsDimension" />
      <fieldset class="basis">
        <legend>统计口径</legend>
        <div class="basis__pills">
          <label class="basis__pill" :class="{ active: basis === 'mileage' }">
            <input v-model="basis" type="radio" value="mileage" :disabled="busy" /> 里程
          </label>
          <label class="basis__pill" :class="{ active: basis === 'sections' }">
            <input v-model="basis" type="radio" value="sections" :disabled="busy" /> 区间数
          </label>
        </div>
      </fieldset>
      <template v-if="dimension === 'area'">
        <SearchSelect id="stats-area" v-model="area" label="范围" placeholder="请输入城市名" :options="cities" :disabled="busy" :clearable="false" />
      </template>
      <label class="check"><input v-model="includeRetired" type="checkbox" :disabled="busy" /> <span>含废线</span></label>
      <!-- 名称只由这个原生 label 提供；分组不挂 aria-labelledby 避免读屏重念。 -->
      <label for="stats-date" class="date-control"><span>统计基准日</span>
        <DateField id="stats-date" :value="onDate" :min="minDate" :max="maxDate" :disabled="busy"
          :aria-invalid="calculation.kind === 'failed'" :aria-describedby="calculation.message ? 'stats-calc' : undefined"
          @change="changeDate" />
      </label>
    </div>

    <div v-if="rows.length > 0" class="table-scroll" role="region" tabindex="0"
      aria-label="已乘坐统计表（可用方向键横向滚动查看完整内容）">
      <table>
        <caption class="sr-only">按当前口径的已乘坐情况</caption>
        <thead>
          <tr>
            <th scope="col">范围</th>
            <th scope="col">已乘坐 / 总计</th>
            <th v-if="dimension !== 'area'" scope="col">已乘坐车站 / 总计</th>
            <th scope="col">说明</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in rows" :key="row.id" :class="{ subtotal: row.subtotal }">
            <th scope="row" :style="{ paddingLeft: `${.75 + (row.level ?? 0) * 1.15}rem` }">
              <span class="row-dot" :class="{ 'row-dot--retired': row.retired }" aria-hidden="true"></span>{{ row.label }}
            </th>
            <td class="metric-cell">
              <span class="metric-text">{{ row.completed }} / {{ row.denominator }}</span>
              <span v-if="parseRowPercent(row.completed, row.denominator) !== null" class="row-bar" aria-hidden="true">
                <i :style="{ width: `${parseRowPercent(row.completed, row.denominator)}%` }" />
              </span>
            </td>
            <td v-if="dimension !== 'area'" class="num-cell">{{ row.stations ? `${formatStations(row.stations.completed)} / ${formatStations(row.stations.denominator)}` : '—' }}</td>
            <td class="note-cell">{{ row.note || '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="empty">当前口径没有可展示的统计。请选择其他范围或重算。</p>
    </div>
    <div v-show="activeTab === 'ride'" id="stats-ride-panel" role="tabpanel" aria-labelledby="stats-ride-tab">
      <RideStatsView v-if="rideOpened" :advanced-records="advancedRecords" :network="dimensions?.network ?? null" />
    </div>
  </section>
</template>

<style scoped>
.stats { display: grid; gap: 1rem; min-width: 0; }
.completion-panel { display: grid; gap: 1rem; min-width: 0; }
.stats-tabs {
  display: flex; gap: .3rem; padding: .3rem; width: fit-content; max-width: 100%;
  border: 1px solid var(--line); border-radius: var(--radius-2); background: var(--surface-2);
}
.stats-tabs button {
  padding: .55rem 1.2rem; border: 1px solid transparent; border-radius: var(--radius-1);
  background: transparent; color: var(--ink-2); font-weight: 600; cursor: pointer;
}
.stats-tabs button[aria-selected='true'] {
  background: var(--surface); border-color: var(--brand-border); color: var(--brand); box-shadow: var(--shadow-1);
}
.stats-tabs button:focus-visible { outline-offset: 2px; }
h2 { margin: 0; }

/* 顶部计算状态条：左侧消息 + 右侧清晰按钮，不再占一整行孤零零的灰按钮 */
.calc-bar {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .6rem 1rem;
  padding: .6rem .9rem; border-radius: var(--radius-1);
  background: var(--brand-tint); border: 1px solid var(--brand-border);
}
.calc-bar--pending, .calc-bar--none { background: var(--info-soft); border-color: var(--info-border); }
.calc-bar--failed, .calc-bar--stale { background: var(--warn-soft); border-color: var(--warn-border); }
.calc { margin: 0; font-size: .88rem; color: var(--brand); font-weight: 500; }
.calc.pending, .calc.running, .calc.none { color: var(--info-ink); }
.calc.failed, .calc.stale { color: var(--warn-ink); }
.old { margin-left: .4rem; padding: .08rem .4rem; background: var(--warn-ink); color: #fff; border-radius: 4px; font-size: .74rem; font-weight: 600; }

/* 方案 B 风格圆环完成度英雄行 */
.stats-rings {
  display: grid; gap: .85rem;
  grid-template-columns: minmax(0, 1fr);
}
.stats-rings.has-station-ring {
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
}
.totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(15rem, 1fr));
  gap: .85rem;
  margin: 0; padding: 0;
  border-radius: var(--radius-2);
}
.total, .ring-extra {
  display: flex; align-items: center; gap: 1rem;
  padding: 1rem 1.15rem;
  background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-2);
  box-shadow: var(--shadow-1);
}
.total__body { display: grid; gap: .18rem; min-width: 0; }
.total__label { font-size: .82rem; font-weight: 600; color: var(--ink-2); }
.total__value { font-size: 1.05rem; font-weight: 700; color: var(--ink); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.total__body small { display: block; font-size: .75rem; font-weight: 400; color: var(--ink-3); line-height: 1.4; }

/* 筛选工具栏 */
.controls {
  display: grid; gap: .75rem 1rem;
  grid-template-columns: repeat(auto-fit, minmax(11.5rem, 1fr));
  align-items: end; min-width: 0;
  padding: .9rem 1rem; background: var(--surface-2);
  border: 1px solid var(--line); border-radius: var(--radius-2);
}
.basis { margin: 0; border: 0; padding: 0; display: grid; gap: .3rem; min-width: 0; }
.basis legend { padding: 0; font-size: .88rem; font-weight: 500; color: var(--ink); }
.basis__pills {
  display: grid; grid-template-columns: 1fr 1fr; gap: 4px;
  padding: 3px; min-height: 44px;
  background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1);
}
.basis__pill {
  display: inline-flex; align-items: center; justify-content: center; gap: .35rem;
  border-radius: 6px; padding: 0 .5rem; font-size: .88rem; font-weight: 500;
  color: var(--ink-2); cursor: pointer; transition: background-color .15s ease, color .15s ease;
}
.basis__pill.active { background: var(--brand-soft); color: var(--brand); font-weight: 650; }
.basis__pill input { margin: 0; min-height: auto; width: auto; }
.check {
  display: inline-flex; align-items: center; gap: .45rem;
  min-height: 44px; padding: 0 .85rem; width: fit-content;
  background: var(--surface); border: 1px solid var(--line-strong); border-radius: var(--radius-1);
  font-size: .88rem; font-weight: 500; color: var(--ink); cursor: pointer;
}
.check input { min-height: auto; width: 1rem; height: 1rem; margin: 0; }
.date-control { display: grid; gap: .3rem; font-size: .88rem; font-weight: 500; color: var(--ink); min-width: 0; }
.date-control :deep(input) { width: 100%; min-width: 0; min-height: 44px; padding: 0 .7rem; font-variant-numeric: tabular-nums; }
label { font-size: .88rem; }
input, select, button { min-height: 44px; font: inherit; }
select, input[type='date'] { padding: 0 .65rem; width: 100%; min-width: 0; }

/* 方案 A 清晰数据对比表 */
.table-scroll { overflow-x: auto; max-width: 100%; border: 1px solid var(--line); border-radius: var(--radius-2); background: var(--surface); }
table { border-collapse: collapse; width: 100%; font-size: .88rem; }
thead th {
  position: sticky; top: 0; z-index: 1;
  background: var(--surface-2); color: var(--ink-3); font-size: .78rem; font-weight: 650;
  letter-spacing: .03em; white-space: nowrap;
}
th, td { border-bottom: 1px solid var(--line); padding: .68rem .8rem; text-align: left; }
tbody tr:last-child th, tbody tr:last-child td { border-bottom: 0; }
tbody tr:hover { background: var(--brand-tint); }
tbody th { font-weight: 600; color: var(--ink); }
.row-dot {
  display: inline-block; width: 7px; height: 7px; border-radius: 50%;
  background: var(--brand); margin-right: .5rem; vertical-align: 1px;
}
.row-dot--retired { background: #94a3b8; }
.metric-cell, .num-cell { font-variant-numeric: tabular-nums; white-space: nowrap; }
.metric-text { font-weight: 600; color: var(--ink); }
.row-bar {
  display: inline-block; width: 56px; height: 5px; margin-left: .65rem;
  border-radius: 999px; background: #e6ece7; vertical-align: middle; overflow: hidden;
}
.row-bar i { display: block; height: 100%; border-radius: 999px; background: var(--brand); }
.note-cell { color: var(--ink-3); font-size: .82rem; }
tbody tr.subtotal { background: var(--brand-soft); }
tbody tr.subtotal th, tbody tr.subtotal td { font-weight: 700; color: var(--brand); }
tbody tr.subtotal:hover { background: var(--brand-soft); }
.empty { margin: 0; padding: 1.2rem; text-align: center; background: var(--surface-2); border: 1px dashed var(--line-strong); border-radius: var(--radius-1); color: var(--ink-2); }

@media (max-width: 900px) {
  .stats-rings.has-station-ring { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 600px) {
  .total, .ring-extra { padding: .85rem .95rem; gap: .75rem; }
  .row-bar { display: none; }
}
</style>
