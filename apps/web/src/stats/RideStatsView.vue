<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { RecordSummaryInput } from '../records/record-commands';
import { rideStatistics, rideYears } from './ride-statistics';
import { formatLength } from './statistics';

const props = defineProps<{
  advancedRecords: readonly RecordSummaryInput[];
  network: TransitNetwork | null;
}>();
const year = ref('all');
const years = computed(() => rideYears(props.advancedRecords));
watch(years, available => {
  if (year.value !== 'all' && !available.includes(year.value)) year.value = 'all';
});
const statistics = computed(() => rideStatistics(props.advancedRecords, props.network, year.value));
function rideLength(metres: number, missing: number): string {
  return formatLength(!props.network || (missing > 0 && metres === 0) ? null : metres);
}
const overview = computed(() => [
  { label: '总乘车次数', value: `${statistics.value.rideCount} 次` },
  { label: '累计乘车总里程', value: rideLength(statistics.value.totalLengthMetres, statistics.value.missingSectionCount) },
  { label: '累计经过区间数', value: `${statistics.value.totalSectionCount} 个区间` },
  { label: '出行天数', value: `${statistics.value.activeDays} 天` },
  { label: '跨线直通次数', value: `${statistics.value.throughRideCount} 次` },
  { label: '环线次数', value: `${statistics.value.loopRideCount} 次` },
]);
const rankings = computed(() => [
  { id: 'ride-lines', title: '最常乘坐线路 Top 10', rows: statistics.value.lines, unit: '次乘车', empty: '暂无线路信息' },
  { id: 'ride-stations', title: '最常上下车站 Top 10', rows: statistics.value.stations, unit: '次乘降', empty: '暂无车站信息' },
]);
</script>

<template>
  <div class="ride-stats">
    <div class="ride-head">
      <h2 id="ride-stats-title">乘车统计</h2>
      <div v-if="advancedRecords.length" class="year-filter">
        <label for="ride-year">统计年份</label>
        <select id="ride-year" v-model="year">
          <option value="all">全部时间</option>
          <option v-for="available in years" :key="available" :value="available">{{ available }}年</option>
        </select>
      </div>
    </div>

    <div v-if="!advancedRecords.length" class="ride-empty" role="status">
      <h3>还没有乘车记录</h3>
      <p>仅统计「乘车记录」，不含「补录」。请先到「乘车记录」记下一次出行。</p>
    </div>
    <template v-else>
      <p class="scope-note">仅统计「乘车记录」，不含「补录」。里程按每次乘坐累加。</p>
      <p class="sr-only" role="status" aria-live="polite">
        {{ year === 'all' ? '全部时间' : `${year}年` }}，共 {{ statistics.rideCount }} 次乘车。
      </p>
      <section aria-labelledby="ride-overview-title">
        <h3 id="ride-overview-title">出行总览</h3>
        <dl class="overview-grid">
          <div v-for="item in overview" :key="item.label" class="overview-card">
            <dt>{{ item.label }}</dt>
            <dd>{{ item.value }}</dd>
          </div>
        </dl>
        <p v-if="!network" class="mileage-note" role="note">线网信息就绪后显示累计里程。</p>
        <p v-else-if="statistics.missingSectionCount" class="mileage-note" role="note">
          {{ statistics.missingSectionCount }} 段乘坐区间缺少里程，累计里程仅含已知部分。
        </p>
      </section>

      <section aria-labelledby="ride-distribution-title">
        <h3 id="ride-distribution-title">时间分布</h3>
        <div class="table-scroll" role="region" aria-labelledby="ride-distribution-title" tabindex="0">
          <table>
            <caption class="sr-only">{{ year === 'all' ? '按年' : '按月' }}的乘车次数与累计里程</caption>
            <thead>
              <tr><th scope="col">{{ year === 'all' ? '年份' : '月份' }}</th><th scope="col">乘车次数</th><th scope="col">累计里程</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in statistics.distribution" :key="row.period">
                <th scope="row">{{ row.period }}</th>
                <td>{{ row.rideCount }} 次</td>
                <td>{{ rideLength(row.totalLengthMetres, row.missingSectionCount) }}<small v-if="network && row.missingSectionCount">（里程不完整）</small></td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="ride-rankings-title">
        <h3 id="ride-rankings-title">高频排行</h3>
        <div v-if="network" class="rankings-grid">
          <section v-for="ranking in rankings" :key="ranking.id" class="rank-card" :aria-labelledby="ranking.id">
            <h4 :id="ranking.id">{{ ranking.title }}</h4>
            <ol v-if="ranking.rows.length" class="rank-list">
              <li v-for="(row, index) in ranking.rows" :key="`${index}-${row.label}`">
                <span class="rank-number" aria-hidden="true">{{ index + 1 }}</span>
                <span class="rank-label">{{ row.label }}</span>
                <span class="rank-count">{{ row.count }} <span class="rank-unit">{{ ranking.unit }}</span></span>
              </li>
            </ol>
            <p v-else class="rank-empty">{{ ranking.empty }}</p>
          </section>
        </div>
        <p v-else class="scope-note" role="status">线网信息就绪后显示线路与车站排行。</p>
      </section>

      <section v-if="statistics.fares.length || statistics.vehicles.length" aria-labelledby="ride-extras-title">
        <h3 id="ride-extras-title">附加信息</h3>
        <div class="rankings-grid">
          <section v-if="statistics.fares.length" class="rank-card" aria-labelledby="ride-fares-title">
            <h4 id="ride-fares-title">已记录票价总计</h4>
            <p class="fare-note">按币种分别合计，不换算汇率。</p>
            <table class="fare-table">
              <caption class="sr-only">各币种已记录票价金额与笔数</caption>
              <thead><tr><th scope="col">币种</th><th scope="col">金额</th><th scope="col">记录笔数</th></tr></thead>
              <tbody>
                <tr v-for="fare in statistics.fares" :key="fare.currency">
                  <th scope="row">{{ fare.currency }}</th><td>{{ fare.amount }}</td><td>{{ fare.count }} 笔</td>
                </tr>
              </tbody>
            </table>
          </section>
          <section v-if="statistics.vehicles.length" class="rank-card" aria-labelledby="ride-vehicles-title">
            <h4 id="ride-vehicles-title">常坐车型 / 编组 Top 10</h4>
            <ol class="rank-list">
              <li v-for="(vehicle, index) in statistics.vehicles" :key="`${index}-${vehicle.label}`">
                <span class="rank-number" aria-hidden="true">{{ index + 1 }}</span>
                <span class="rank-label">{{ vehicle.label }}</span>
                <span class="rank-count">{{ vehicle.count }} <span class="rank-unit">次乘车</span></span>
              </li>
            </ol>
          </section>
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.ride-stats { display: grid; gap: 1.25rem; min-width: 0; }
.ride-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: .8rem; }
h2, h3, h4, p, dl, dd { margin: 0; }
h3 { margin-bottom: .75rem; font-size: 1rem; }
h4 { font-size: .95rem; }
.year-filter { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; font-size: .88rem; }
select { min-width: 9rem; }
.scope-note, .fare-note { color: var(--ink-2); font-size: .83rem; line-height: 1.6; }
.overview-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .75rem; }
.overview-card {
  padding: 1rem 1.1rem; background: var(--surface); border: 1px solid var(--line);
  border-radius: var(--radius-2); box-shadow: var(--shadow-1);
}
.overview-card:nth-child(-n + 2) { background: var(--brand-tint); border-color: var(--brand-border); }
dt { font-size: .82rem; color: var(--ink-2); font-weight: 500; }
dd { margin-top: .4rem; font-size: 1.3rem; font-weight: 750; color: var(--ink); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.mileage-note { margin-top: .7rem; color: var(--warn-ink); font-size: .85rem; line-height: 1.6; }
.table-scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: var(--radius-2); background: var(--surface); }
table { border-collapse: collapse; width: 100%; font-size: .88rem; font-variant-numeric: tabular-nums; }
th, td { padding: .75rem .85rem; text-align: left; border-bottom: 1px solid var(--line); }
thead th { background: var(--surface-2); color: var(--ink-2); font-size: .8rem; white-space: nowrap; }
tbody th { font-weight: 600; }
tbody tr:last-child th, tbody tr:last-child td { border-bottom: 0; }
td small { display: block; color: var(--warn-ink); font-size: .75rem; }
.rankings-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .85rem; align-items: start; }
.rank-card { min-width: 0; padding: 1rem; background: var(--surface); border: 1px solid var(--line); border-radius: var(--radius-2); }
.rank-list { margin: .6rem 0 0; padding: 0; list-style: none; }
.rank-list li { display: grid; grid-template-columns: 1.6rem minmax(0, 1fr) auto; align-items: baseline; gap: .55rem; padding: .65rem 0; border-bottom: 1px solid var(--line); }
.rank-list li:last-child { padding-bottom: 0; border-bottom: 0; }
.rank-number { color: var(--brand); font-weight: 700; font-variant-numeric: tabular-nums; }
.rank-label { overflow-wrap: anywhere; font-size: .88rem; }
.rank-count { text-align: right; font-weight: 650; font-variant-numeric: tabular-nums; white-space: nowrap; }
.rank-unit { font-size: .75rem; color: var(--ink-2); font-weight: 400; }
.rank-empty { padding-top: .8rem; color: var(--ink-2); font-size: .85rem; }
.fare-note { margin-top: .5rem; }
.fare-table { margin-top: .5rem; }
.fare-table th, .fare-table td { padding: .65rem .35rem; overflow-wrap: anywhere; }
.ride-empty { padding: 2rem 1.25rem; text-align: center; border: 1px dashed var(--line-strong); border-radius: var(--radius-2); background: var(--surface-2); }
.ride-empty p { max-width: 30rem; margin: .5rem auto 0; font-size: .9rem; line-height: 1.7; color: var(--ink-2); }
@media (max-width: 700px) {
  .overview-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .rankings-grid { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 380px) {
  .overview-card { padding: .8rem; }
  dd { font-size: 1.1rem; }
  .rank-count { white-space: normal; }
}
</style>
