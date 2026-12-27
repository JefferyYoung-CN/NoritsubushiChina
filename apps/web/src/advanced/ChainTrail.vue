<script setup lang="ts">
/**
 * 当前链的只读呈现：铁道竖向站序、段数/区间数/里程、线路顺序。
 */
import type { ChainSummary } from './chain';
import { formatLength } from '../stats/statistics';

defineProps<{ summary: ChainSummary }>();
</script>

<template>
  <section class="trail" aria-labelledby="adv-chain">
    <h4 id="adv-chain">
      当前链：{{ summary.legCount }} 段 · {{ summary.sectionIds.length }} 区间 · {{ formatLength(summary.lengthMetres) }}
    </h4>
    <ol class="chain">
      <li v-for="(station, index) in summary.stations" :key="`${station.stationId}-${index}`"
        :class="{ 'is-end': index === 0 || index === summary.stations.length - 1 }">
        {{ station.stationName }}<span v-if="index === 0" class="sub">起点</span>
      </li>
    </ol>
    <!-- 整圈记录起终点相同：站序只列一次起点，整圈含义用文字写明（读屏可读，不靠图标）。 -->
    <p v-if="summary.loop" class="loop">{{ summary.fromStation.stationName }} → {{ summary.toStation?.stationName }} · 整圈</p>
    <p class="note">径路只读：{{ summary.serviceLineLabels.join(' → ') || '尚未选择线路' }}。</p>
  </section>
</template>

<style scoped>
.trail { display: grid; gap: .5rem; min-width: 0; padding-top: .5rem; }
h4 { margin: 0; font-size: .88rem; color: var(--ink); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.chain {
  --rail-x: 8px;
  --rail-pad: 22px;
  position: relative; margin: 0; padding: .2rem 0 .2rem var(--rail-pad); list-style: none;
  display: grid; gap: .38rem; font-size: .86rem; color: var(--ink-2);
}
.chain::before {
  content: ""; position: absolute; left: var(--rail-x); top: calc(.2rem + .79em); bottom: calc(.2rem + .79em); width: 2px;
  transform: translateX(-50%);
  background: var(--brand-border);
}
.chain li { position: relative; overflow-wrap: anywhere; }
.chain li::before {
  content: ""; position: absolute; left: calc(var(--rail-x) - var(--rail-pad)); top: .79em;
  width: 8px; height: 8px; transform: translate(-50%, -50%); z-index: 1;
  border-radius: 50%; background: var(--surface); border: 2px solid var(--brand);
}
.chain li.is-end { font-weight: 650; color: var(--ink); }
.chain li.is-end::before { background: var(--brand); }
.sub {
  margin-left: .4rem; padding: .05rem .38rem; border-radius: 4px;
  background: var(--brand-soft); color: var(--brand); font-size: .74rem; font-weight: 600;
}
.loop { margin: 0; font-weight: 600; color: var(--brand); font-size: .86rem; overflow-wrap: anywhere; }
.note { margin: 0; font-size: .82rem; color: var(--ink-3); overflow-wrap: anywhere; }
</style>
