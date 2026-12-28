<script setup lang="ts">
import { computed } from 'vue';
import { SECTION_STYLE, RETIRED_SECTION_STYLE, UNCOMPLETED_STROKE, VISITED_STATION_FILL, UNVISITED_STATION_FILL, STATION_FILL, STATION_RING } from './styles';
import type { SectionStatus } from './types';

/**
 * 图例：把区间状态的线型、车站标记和坐标来源说明放在图旁。
 *
 * 图例本身承担非颜色唯一编码的说明职责：即使颜色不可辨，线型（实线/虚线）
 * 与文字描述也能区分状态，因此图例不是可选装饰。
 */
const props = withDefaults(
  defineProps<{
    showStations?: boolean;
    showFallback?: boolean;
    showCompletion?: boolean;
    showStationCompletion?: boolean;
    showRetired?: boolean;
    stationCount?: number;
    sectionCount?: number;
    hiddenLabelCount?: number;
  }>(),
  { showStations: true, stationCount: 0, sectionCount: 0, hiddenLabelCount: 0 },
);

const SECTION_ORDER: readonly Exclude<SectionStatus, 'retired'>[] = ['operated', 'temporary'];
const sectionItems = computed(() => props.showCompletion ? [
  { status: 'completed', stroke: VISITED_STATION_FILL, width: 3.2, dash: 'none', description: '已乘坐区间（线路原色粗实线）' },
  { status: 'uncompleted', stroke: UNCOMPLETED_STROKE, width: 1.6, dash: 'none', description: '未乘坐区间（浅灰细实线）' },
  { status: 'temporary', ...SECTION_STYLE.temporary },
  ...(props.showRetired ? [{ status: 'retired', ...RETIRED_SECTION_STYLE }] : []),
] : SECTION_ORDER.map(status => ({ status, ...SECTION_STYLE[status] })));
const stationItems = computed(() => !props.showStations ? [] : props.showCompletion && props.showStationCompletion ? [
  { status: 'visited', fill: VISITED_STATION_FILL, stroke: '#ffffff', radius: 5, description: '已完站（实心青绿点）' },
  { status: 'unvisited', fill: UNVISITED_STATION_FILL, stroke: '#94a3b8', radius: 3.2, description: '未完站（白底灰边点）' },
] : [{ status: 'station', fill: STATION_FILL, stroke: STATION_RING, radius: 4, description: '车站（点）' }]);

const hiddenLabelText = computed(() =>
  props.showStations && props.hiddenLabelCount > 0 ? `为防重叠，${props.hiddenLabelCount} 个站名标签已省略。` : '',
);
</script>

<template>
  <div class="map-legend">
    <ul class="map-legend__list">
      <li v-for="item in sectionItems" :key="item.status" class="map-legend__item" :data-status="item.status">
        <svg class="map-legend__swatch" width="36" height="12" viewBox="0 0 36 12" aria-hidden="true" focusable="false">
          <line
            x1="2"
            y1="6"
            x2="34"
            y2="6"
            :stroke="item.stroke"
            :stroke-width="item.width"
            :stroke-dasharray="item.dash === 'none' ? undefined : item.dash"
            :stroke-linecap="item.dash === 'none' ? 'round' : 'butt'"
          />
        </svg>
        <span>{{ item.description }}</span>
      </li>
      <li v-if="showFallback" class="map-legend__item" data-status="fallback">
        <svg class="map-legend__swatch" width="36" height="12" viewBox="0 0 36 12" aria-hidden="true" focusable="false">
          <line x1="2" y1="6" x2="34" y2="6" :stroke="SECTION_STYLE.operated.stroke" stroke-width="2" stroke-dasharray="2 5" opacity="0.55" />
        </svg>
        <span>端点直连（暂缺真实线形）</span>
      </li>
      <li v-for="item in stationItems" :key="item.status" class="map-legend__item" :data-status="item.status">
        <svg class="map-legend__swatch" width="36" height="12" viewBox="0 0 36 12" aria-hidden="true" focusable="false">
          <circle cx="18" cy="6" :r="item.radius" :fill="item.fill" :stroke="item.stroke" stroke-width="1.5" />
        </svg>
        <span>{{ item.description }}</span>
      </li>
    </ul>
    <p class="map-legend__summary">共 <template v-if="showStations">{{ stationCount }} 站、</template>{{ sectionCount }} 个区间。</p>
    <p v-if="hiddenLabelText" class="map-legend__note">{{ hiddenLabelText }}</p>
  </div>
</template>

<style scoped>
.map-legend {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  align-items: baseline;
  margin-top: 8px;
  font-size: 12px;
  color: var(--ink-2);
}

.map-legend__list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.map-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.map-legend__swatch {
  flex: none;
}

.map-legend__summary,
.map-legend__note {
  margin: 0;
}
</style>
