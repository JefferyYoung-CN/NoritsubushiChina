<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import MapLegend from './MapLegend.vue';
import { buildMapScene, type SceneSection, type SceneStation } from './scene';
import type { PlacedLabel } from './label-placement';
import {
  sectionVisual,
  VISITED_STATION_FILL,
  UNVISITED_STATION_FILL,
  STATION_FILL,
  STATION_LABEL,
  STATION_RING,
} from './styles';
import type { MapSectionInput, MapStationInput } from './types';
import type { ProjectionKind } from './projection';

/**
 * 只读线路示意图（自绘 SVG，无底图、无第三方地图库）。
 *
 * 契约：所有数据由 props 传入；组件不读写 IndexedDB、不导入 Node 专用模块、不发网络
 * 请求，因此可以放进只读概览页，也可以被日期视图以筛选后的站点/区间子集复用。
 * 站名标签布局在 scene.ts 里完成（确定性贪心），组件只负责渲染，便于单测。
 */
const props = withDefaults(
  defineProps<{
    network: TransitNetwork;
    /** onDate（YYYY-MM-DD）；缺省取快照日期，仅用于站名与区间状态的展示推导。 */
    onDate?: string;
    stations?: readonly MapStationInput[];
    sections?: readonly MapSectionInput[];
    sectionGeometry?: ReadonlyMap<string, readonly (readonly [number, number])[]> | null;
    includeRetired?: boolean;
    showStations?: boolean;
    showCompletionLegend?: boolean;
    showStationCompletionLegend?: boolean;
    sourceKind?: string;
    selectedStationId?: string | null;
    highlightStationId?: string | null;
    highlightSectionIds?: readonly string[];
    /** 逻辑画布尺寸（viewBox）；实际显示宽度跟随容器，保持比例缩放。 */
    width?: number;
    height?: number;
    padding?: number;
    projection?: ProjectionKind;
    title?: string;
    description?: string;
    /** 适配器：宿主可在监听 select 之外直接传回调；两者都会收到同一次选择。 */
    onSelect?: (stationId: string) => void;
  }>(),
  {
    onDate: undefined,
    stations: undefined,
    sections: undefined,
    includeRetired: false,
    showStations: true,
    showCompletionLegend: false,
    showStationCompletionLegend: false,
    selectedStationId: null,
    highlightStationId: null,
    highlightSectionIds: () => [],
    width: 640,
    height: 400,
    padding: 24,
    projection: 'mercator',
    title: '线路示意图',
    description: undefined,
    onSelect: undefined,
  },
);

const emit = defineEmits<{ select: [stationId: string] }>();

// 稳定且唯一的 id，供 <title>/<desc> 与 aria-labelledby 关联；useId 由 Vue 按应用实例编号。
const uid = useId();

const scene = computed(() =>
  buildMapScene({
    network: props.network,
    includeRetired: props.includeRetired,
    labelScale: labelScale.value,
    onDate: props.onDate ?? props.network.snapshotAsOf.slice(0, 10),
    stations: props.stations,
    sections: props.sections,
    sectionGeometry: props.sectionGeometry,
    highlightStationId: props.highlightStationId,
    highlightSectionIds: props.highlightSectionIds,
    selectedStationId: props.selectedStationId,
    width: props.width,
    height: props.height,
    padding: props.padding,
    projection: props.projection,
  }),
);

// 渲染用的扁平视图：两种状态字段一致，模板里不必对联合类型再做收窄。
const view = computed(() => {
  const current = scene.value;
  if (!current.available) {
    return {
      available: false as const,
      message: current.message,
      stations: [] as readonly SceneStation[],
      sections: [] as readonly SceneSection[],
      labels: [] as readonly PlacedLabel[],
      hiddenLabelIds: [] as readonly string[],
    };
  }
  return {
    available: true as const,
    message: '',
    stations: current.stations,
    sections: current.sections,
    labels: current.labels,
    hiddenLabelIds: current.hiddenLabelIds,
  };
});

const scale = ref(1);
const labelScale = computed(() => scale.value <= 1.2 ? 1 : Math.round(scale.value * 2) / 2);
const tx = ref(0);
const ty = ref(0);
const compensation = computed(() => 1 / Math.pow(scale.value, 0.7));
const viewportTransform = computed(() => `translate(${tx.value} ${ty.value}) scale(${scale.value})`);
const geometry = computed(() => scene.value.geometrySummary);
const isSimulated = computed(() => props.sourceKind === 'simulated');
const isOsm = computed(() => !props.sourceKind || !isSimulated.value || /OpenStreetMap/i.test(props.network.attribution));
const geometrySource = computed(() => isOsm.value
  ? (isSimulated.value ? 'OpenStreetMap 轨道几何（历史重建模拟数据）' : 'OpenStreetMap 轨道几何')
  : '模拟示意几何（非真实 OSM 轨道）');
function visual(section: SceneSection) { return sectionVisual(section, geometry.value.trackCount); }
function zoom(factor: number, x = props.width / 2, y = props.height / 2): void {
  if (![factor, x, y, scale.value, tx.value, ty.value].every(Number.isFinite) || factor <= 0 || scale.value <= 0) return;
  const next = Math.min(12, Math.max(1, scale.value * factor));
  const ratio = next / scale.value;
  const nextX = x - (x - tx.value) * ratio, nextY = y - (y - ty.value) * ratio;
  if (![next, nextX, nextY].every(Number.isFinite)) return;
  tx.value = nextX;
  ty.value = nextY;
  scale.value = next;
}
function reset(): void { scale.value = 1; tx.value = 0; ty.value = 0; }
// 只在区间身份集合改变时复位，完成状态更新及重排保留用户视口。
watch(() => JSON.stringify(props.sections?.map(section => section.id).sort() ?? null), reset);
function stationRadius(station: SceneStation): number {
  const active = station.selected || station.highlighted;
  return (station.completion === 'visited' ? (active ? 6 : 5)
    : station.completion === 'unvisited' ? (active ? 5 : 3.2) : (active ? 5.5 : 4)) * compensation.value;
}
// 将浏览器屏幕坐标换算到 SVG viewBox 逻辑坐标系，供缩放与拖拽共享。
function localPoint(event: MouseEvent) {
  const svg = event.currentTarget as SVGSVGElement;
  const matrix = svg.getScreenCTM();
  if (!matrix) return { x: props.width / 2, y: props.height / 2 };
  const point = svg.createSVGPoint();
  point.x = event.clientX; point.y = event.clientY;
  const transformed = point.matrixTransform(matrix.inverse());
  return Number.isFinite(transformed.x) && Number.isFinite(transformed.y)
    ? { x: transformed.x, y: transformed.y } : { x: props.width / 2, y: props.height / 2 };
}
function wheel(event: WheelEvent): void {
  const point = localPoint(event);
  zoom(Math.exp(-event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? props.height : 1) * 0.002), point.x, point.y);
}
let drag: { id: number; x: number; y: number; tx: number; ty: number; clientX: number; clientY: number } | null = null;
let suppressClick = false;
const dragging = ref(false);
function pointerDown(event: PointerEvent): void {
  if (event.button !== 0 || drag) return;
  suppressClick = false;
  const point = localPoint(event);
  drag = { id: event.pointerId, x: point.x, y: point.y, tx: tx.value, ty: ty.value, clientX: event.clientX, clientY: event.clientY };
}
function pointerMove(event: PointerEvent): void {
  if (!drag || event.pointerId !== drag.id) return;
  const distance = Math.hypot(event.clientX - drag.clientX, event.clientY - drag.clientY);
  if (!Number.isFinite(distance) || (!suppressClick && distance < 5)) return;
  const point = localPoint(event);
  const nextX = drag.tx + point.x - drag.x, nextY = drag.ty + point.y - drag.y;
  if (![nextX, nextY].every(Number.isFinite)) return;
  suppressClick = true;
  dragging.value = true;
  (event.currentTarget as SVGSVGElement).setPointerCapture(event.pointerId);
  tx.value = nextX;
  ty.value = nextY;
}
function pointerEnd(event: PointerEvent): void {
  if (drag?.id !== event.pointerId) return;
  const svg = event.currentTarget as SVGSVGElement;
  if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
  drag = null;
  dragging.value = false;
}
function guardClick(event: MouseEvent): void {
  if (suppressClick && event.detail !== 0) { event.stopPropagation(); event.preventDefault(); }
  suppressClick = false;
}
const viewBox = computed(() => `0 0 ${props.width} ${props.height}`);

const sceneDescription = computed(() => {
  if (props.description) return props.description;
  const current = scene.value;
  if (!current.available) return current.message;
  const statuses = current.sections.reduce<Record<string, number>>((counts, section) => {
    counts[section.status] = (counts[section.status] ?? 0) + 1;
    return counts;
  }, {});
  const parts = [
    props.showStations ? `共 ${current.stations.length} 个车站、${current.sections.length} 个区间`
      : `共 ${current.sections.length} 个区间`,
    `运营 ${statuses.operated ?? 0}、临时停运 ${statuses.temporary ?? 0}`,
    current.geometrySummary.trackCount > 0
      ? `按 ${geometrySource.value}绘制，无底图（真实线形 ${current.geometrySummary.trackCount}/${current.geometrySummary.total}，其余端点直连）`
      : '按站点坐标投影绘制，无底图，区间为端点直连',
  ];
  return `${parts.join('；')}。`;
});

function stationAriaLabel(station: { label: string; selected: boolean; highlighted: boolean }): string {
  const marks = [station.selected ? '已选中' : '', station.highlighted ? '高亮' : ''].filter(Boolean).join('，');
  return marks.length > 0 ? `${station.label}（${marks}）` : station.label;
}

function select(stationId: string): void {
  emit('select', stationId);
  props.onSelect?.(stationId);
}
</script>

<template>
  <section class="transit-map" :aria-label="title">
    <!-- 缺坐标或没有站点时不画任何图形，也不补造底图：直接给出可读降级说明。 -->
    <p v-if="!view.available" class="transit-map__notice" role="status">{{ view.message }}</p>
    <template v-else>
      <div class="transit-map__stage">
        <svg
          class="transit-map__canvas"
          :class="{ 'transit-map__canvas--dragging': dragging }"
          role="img"
          :viewBox="viewBox"
          :aria-labelledby="`${uid}-title ${uid}-desc`"
          preserveAspectRatio="xMidYMid meet"
          focusable="false"
          @wheel.prevent="wheel"
          @pointerdown="pointerDown"
          @pointermove="pointerMove"
          @pointerup="pointerEnd"
          @pointercancel="pointerEnd"
          @lostpointercapture="pointerEnd"
          @pointerleave="!suppressClick && pointerEnd($event)"
          @click.capture="guardClick"
        >
          <title :id="`${uid}-title`">{{ title }}</title>
          <desc :id="`${uid}-desc`">{{ sceneDescription }}</desc>

          <g class="transit-map__viewport" :transform="viewportTransform">
          <g class="transit-map__sections" aria-hidden="true">
            <path
              v-for="section in view.sections"
              :key="section.id"
              class="transit-map__section"
              :data-section-id="section.id"
              :data-status="section.status"
              :data-geometry="section.geometryState"
              :d="section.points.map((point, index) => `${index ? 'L' : 'M'} ${point.x} ${point.y}`).join(' ')"
              :stroke="visual(section).stroke"
              :stroke-width="visual(section).width * compensation"
              :stroke-dasharray="visual(section).dash"
              :opacity="visual(section).opacity"
              stroke-linecap="round"
              fill="none"
            />
          </g>

          <g v-if="showStations" class="transit-map__labels" aria-hidden="true">
            <text
              v-for="label in view.labels"
              :key="label.id"
              class="transit-map__label"
              :data-station-id="label.id"
              :x="label.textX"
              :y="label.textY"
              :text-anchor="label.textAnchor"
              :font-size="11 * compensation"
              :style="{ strokeWidth: `${2.5 * compensation}px` }"
              :fill="STATION_LABEL"
            >
              {{ label.text }}
            </text>
          </g>

          <g v-if="showStations" class="transit-map__stations">
            <!-- 键盘可达：每个车站是一个可聚焦按钮，回车/空格与点击等价；选中态同时用文本与圆环表达。 -->
            <g
              v-for="station in view.stations"
              :key="station.id"
              class="map-station"
              :class="{
                'map-station--selected': station.selected,
                'map-station--highlighted': station.highlighted,
              }"
              :data-station-id="station.id"
              role="button"
              tabindex="0"
              :aria-label="stationAriaLabel(station)"
              :aria-pressed="station.selected ? 'true' : 'false'"
              @click="select(station.id)"
              @keydown.enter.prevent="select(station.id)"
              @keydown.space.prevent="select(station.id)"
            >
              <!-- r=22：390px 视图下 SVG 缩放约 0.59，视觉圆点不变但命中圈 ≥24px；删除 :focus{outline:none}，保留全局焦点轮廓。 -->
              <circle class="map-station__hit" :cx="station.point.x" :cy="station.point.y" r="22" fill="transparent" vector-effect="non-scaling-stroke" />
              <circle
                class="map-station__dot"
                :cx="station.point.x"
                :cy="station.point.y"
                :r="stationRadius(station)"
                :fill="station.completion === 'visited' ? VISITED_STATION_FILL : station.completion === 'unvisited' ? UNVISITED_STATION_FILL : station.selected ? STATION_RING : STATION_FILL"
                :stroke="station.completion === 'visited' ? '#ffffff' : station.completion === 'unvisited' ? '#94a3b8' : STATION_RING"
                :stroke-width="1.5 * compensation"
              />
              <circle
                v-if="station.highlighted"
                class="map-station__highlight"
                :cx="station.point.x"
                :cy="station.point.y"
                :r="8 * compensation"
                fill="none"
                :stroke="STATION_RING"
                :stroke-width="1.5 * compensation"
                stroke-dasharray="3 3"
              />
              <circle
                v-if="station.selected"
                class="map-station__ring"
                :cx="station.point.x"
                :cy="station.point.y"
                :r="8 * compensation"
                fill="none"
                :stroke="STATION_RING"
                :stroke-width="2.5 * compensation"
              />
            </g>
          </g>
          </g>
        </svg>
        <div class="transit-map__controls" role="group" aria-label="地图缩放控制">
          <button type="button" :disabled="scale >= 12" @click="zoom(1.5)">放大</button>
          <button type="button" :disabled="scale <= 1" @click="zoom(1 / 1.5)">缩小</button>
          <button type="button" @click="reset">复位</button>
        </div>
      </div>

      <MapLegend
        :show-stations="showStations"
        :show-completion="showCompletionLegend"
        :show-station-completion="showStationCompletionLegend"
        :show-retired="includeRetired"
        :show-fallback="geometry.trackCount > 0 && geometry.fallbackCount > 0"
        :station-count="view.stations.length"
        :section-count="view.sections.length"
        :hidden-label-count="view.hiddenLabelIds.length"
      />

      <p class="transit-map__note">
        {{
          geometry.trackCount > 0
            ? (geometry.fallbackCount > 0
                ? `无底图线形：按 ${geometrySource}绘制（${geometry.trackCount}/${geometry.total} 段折线，其余 ${geometry.fallbackCount} 段暂以端点直连兜底）。`
                : `无底图线形：按 ${geometrySource}绘制（${geometry.trackCount}/${geometry.total} 段折线）。`)
            : '无底图示意：仅按车站坐标投影绘制，区间为端点直连，不代表真实线路走向。'
        }}
      </p>
      <p class="transit-map__attribution">
        <template v-if="isOsm">
        坐标来源：OpenStreetMap（WGS-84） ·
        <a href="https://www.openstreetmap.org/copyright" rel="noreferrer noopener" target="_blank">
          © OpenStreetMap contributors
        </a>
        <template v-if="isSimulated"> · 历史重建模拟数据（非真实运营）</template>
        </template>
        <template v-else>坐标来源：模拟数据（仅用于场景验证）。</template>
      </p>
    </template>
  </section>
</template>

<style scoped>
.transit-map {
  max-width: 100%;
  min-width: 0;
}

.transit-map__stage {
  position: relative;
  background-color: #eff3ef;
  background-image: radial-gradient(#d2dcd4 1px, transparent 1px);
  background-size: 20px 20px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-2);
  overflow: hidden;
}

/* 关键：宽度跟随容器、按 viewBox 比例缩放，390px 窄屏下不会横向溢出。 */
.transit-map__canvas {
  display: block;
  width: 100%;
  height: auto;
  max-width: 100%;
  overflow: hidden;
  touch-action: none;
  user-select: none;
  cursor: grab;
}

.transit-map__canvas--dragging, .transit-map__canvas--dragging * { cursor: grabbing; }
.transit-map__controls {
  position: absolute;
  left: .75rem;
  bottom: .75rem;
  display: inline-flex;
  background: rgb(255 255 255 / 92%);
  backdrop-filter: blur(6px);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-1);
  box-shadow: var(--shadow-1);
  overflow: hidden;
}
.transit-map__controls button {
  min-height: 36px;
  padding: .25rem .75rem;
  font-size: .82rem;
  border: 0;
  border-right: 1px solid var(--line);
  border-radius: 0;
  background: transparent;
}
.transit-map__controls button:last-child { border-right: 0; }
.transit-map__controls button:hover:not(:disabled) { background: var(--brand-soft); }

@media (max-width: 520px) {
  .transit-map__controls {
    position: static;
    margin: .5rem;
  }
}

.transit-map__section {
  pointer-events: none;
}


.transit-map__label {
  pointer-events: none;
  font-family: system-ui, -apple-system, 'Noto Sans CJK SC', sans-serif;
  paint-order: stroke;
  stroke: #ffffff;
  stroke-width: 2.5px;
  stroke-linejoin: round;
}

.map-station {
  cursor: pointer;
}

/* 焦点绘制在可见圆点上，避免透明命中圈随缩放撑大焦点框。 */
.map-station:focus-visible {
  outline: 2px solid transparent;
  outline-offset: 2px;
}

.map-station:focus-visible .map-station__dot {
  stroke: #b45c21;
  stroke-width: 3;
  vector-effect: non-scaling-stroke;
}

.transit-map__notice {
  margin: 0;
  padding: 12px 14px;
  border: 1px solid #cbd5e1;
  border-radius: 8px;
  background: #f8fafc;
  color: #334155;
  font-size: 13px;
  line-height: 1.5;
}

.transit-map__note,
.transit-map__attribution {
  margin: 6px 0 0;
  color: #475569;
  font-size: 12px;
  line-height: 1.5;
}
</style>
