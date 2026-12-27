<script setup lang="ts">
/**
 * 乘车记录面板：方案 A 宽屏双栏铁道工作台（左渐进录入 + 右 RailLab 风格竖向轨线预览）。
 * 只负责渲染与转发事件，链的状态机仍在 ./useChainEditor，不改动任何业务语义与无障碍契约。
 */
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { computed, nextTick, ref } from 'vue';
import type { Leg, ServiceCandidate } from './chain';
import type { DirectionOption } from './directionOptions';
import type { AdvancedRecordInput, PendingItem } from './panelTypes';
import type { RideDetails, VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import type { ThroughServicePair } from '../../../../packages/application/topology-mapping.mjs';
import { formatLength } from '../stats/statistics';
import SearchSelect from '../components/SearchSelect.vue';
import ChainTrail from './ChainTrail.vue';
import PathTargets from './PathTargets.vue';
import PendingList from './PendingList.vue';
import SavedPrompt from './SavedPrompt.vue';
import SaveForm from './SaveForm.vue';
import { useChainEditor } from './useChainEditor';

const props = defineProps<{
  network: TransitNetwork;
  onDate: string;
  services: readonly ServiceCandidate[];
  pending: readonly PendingItem[];
  saved?: { recordId: string; message: string; occurredOn?: string } | null;
  saveError?: string;
  vehicleFeedback?: { ok: boolean; message: string } | null;
  disabled?: boolean;
  throughServicePairs?: readonly ThroughServicePair[];
  throughPairNote?: string;
}>();
const emit = defineEmits<{
  start: [stationId: string];
  continue: [serviceLineId: string];
  rollback: [];
  save: [recordInput: AdvancedRecordInput];
  delete: [record: { layer: 'basic' | 'advanced'; recordId: string }];
  vehicle: [recordId: string, details: VehicleDetails, rideDetails?: RideDetails, vehicleRef?: VehicleRef];
  restart: [];
}>();
const root = ref<HTMLElement | null>(null);
function focusAfter(action: () => void, selector: string): void {
  action();
  void nextTick(() => root.value?.querySelector<HTMLElement>(selector)?.focus());
}

const editor = useChainEditor(props, {
  start: (stationId) => emit('start', stationId),
  continue: (serviceLineId) => emit('continue', serviceLineId),
  rollback: () => emit('rollback'),
  save: (input) => emit('save', input),
  delete: (recordId) => emit('delete', recordId),
});

const {
  originId, draft, paths, choices, directions, direction, legDirections, error, notice,
  stations, availableServices, summary, endStationName, busy, canSave, endIsPassenger, stepLabel,
  chooseOrigin, chooseService, chooseDirection, chooseContinuation, pickTarget, back, save, remove,
  clearOrigin, clearLine, stationName,
} = editor;

const hasContinuations = computed(() => (choices.value?.services.length ?? 0) > 0);

function directionAria(option: DirectionOption): string {
  const anchor = option.anchor;
  return anchor ? `${option.label}，${anchor.fromName} 到 ${anchor.toName} 方向` : option.label;
}

function legLineLabel(leg: Leg, index: number): string {
  const label = props.services.find(service => service.serviceLineId === leg.serviceLineId)?.label
    ?? '未知线路';
  const directionLabel = legDirections.value[index]?.label ?? null;
  return directionLabel ? `${label} · ${directionLabel}` : label;
}

const continuationNote = computed(() => ((choices.value?.services ?? [])
  .some(row => row.selfThrough && row.direction !== null)
  ? '简单环线默认与自身直通：续圈沿用本段已选方向、不再询问；其它线路只认显式维护的直通对，不按连通性推断。'
  : '直通只认显式维护的线路对，不按连通性推断；下车换乘另一条线路请另开一条记录。'));
</script>

<template>
  <section ref="root" class="adv" :aria-labelledby="saved ? 'adv-saved' : 'adv-title'" :aria-busy="busy ? 'true' : 'false'">
    <SavedPrompt v-if="saved" :saved="saved" :occurred-on="saved.occurredOn ?? props.onDate" :disabled="busy" :feedback="vehicleFeedback"
      @vehicle="(id, details, ride, reference) => reference !== undefined ? emit('vehicle', id, details, ride, reference) : ride !== undefined ? emit('vehicle', id, details, ride) : emit('vehicle', id, details)"
      @restart="focusAfter(() => { clearOrigin(); emit('restart'); }, '#adv-origin')" />
    <template v-else>
      <div class="adv-grid">
        <!-- 左栏：渐进式乘车录入 -->
        <div class="adv-main">
          <div class="adv-head">
            <div class="section-head">
              <h2 id="adv-title"><span class="step-num" aria-hidden="true">1</span>乘车记录（多段链式）</h2>
              <p class="note">已保存记录的日期与径路不能直接修改；需要更正时请删除后重新录入。</p>
            </div>
            <span class="badge">乘车日期 {{ props.onDate }} · 只读</span>
          </div>

          <div class="adv-step-row">
            <p class="step" role="status" aria-live="polite">当前步骤：{{ stepLabel || '载入中…' }}</p>
            <p id="adv-date-note" class="note date-note">日期取自本页乘车日期；链的每一段都固定在该日期，保存后不能直接修改。</p>
          </div>

          <div class="row">
            <SearchSelect id="adv-origin" v-model="originId" label="起点站" :options="stations" :disabled="busy"
              describedby="adv-date-note" @search="clearOrigin" @update:model-value="chooseOrigin" />
          </div>

          <p v-if="draft && draft.legs.length > 0 && !endIsPassenger" class="warn" role="alert">当前到达站不办理客运，不能在这里终到；请继续接续或回退一段。</p>

          <template v-if="draft">
            <section v-if="draft.legs.length === 0" class="block" aria-labelledby="adv-line-title">
              <h4 id="adv-line-title">{{ endStationName }} 当日候选线路</h4>
              <p v-if="availableServices.length === 0" class="empty">该站在当日没有可用运营线路；请换起点或先核对日期。</p>
              <SearchSelect v-else id="adv-service" label="首段线路" :model-value="paths?.service.serviceLineId ?? directions?.service.serviceLineId ?? ''"
                :options="availableServices.map(service => ({ id: service.serviceLineId, label: service.label, description: service.lineNames.join(' / ') }))"
                :disabled="busy" :clearable="false" @search="clearLine" @update:model-value="id => { const service = availableServices.find(row => row.serviceLineId === id); if (service) focusAfter(() => chooseService(service), '#adv-target, #adv-direction input'); }" />
            </section>

            <section v-if="directions" class="block direction-step" aria-labelledby="adv-direction-title">
              <h4 id="adv-direction-title">第 {{ draft.legs.length + 1 }} 段 · {{ directions.service.label }}（当前在 {{ directions.fromStation.stationName }}站）方向</h4>
              <fieldset id="adv-direction" class="direction-group">
                <legend>乘车方向</legend>
                <div class="direction-options">
                  <label v-for="option in directions.options" :key="option.direction" class="direction-option"
                    :class="{ selected: direction === option.direction }">
                    <input type="radio" name="adv-direction" :value="option.direction"
                      :checked="direction === option.direction" :disabled="busy" :aria-label="directionAria(option)"
                      @change="chooseDirection(option)" />
                    <span class="direction-label">{{ option.label }}</span>
                    <span v-if="option.anchor" class="direction-anchor">{{ option.anchor.fromName }} → {{ option.anchor.toName }}</span>
                  </label>
                </div>
              </fieldset>
              <p class="note">方向是线路自身的运行方式；选定后每个到站只有一种走法。</p>
              <button v-if="!paths" type="button" class="back-button" :disabled="busy" @click="focusAfter(clearLine, '#adv-service, #adv-continuation')">返回选线</button>
            </section>

            <div v-if="paths" class="block target-step">
              <PathTargets :paths="paths" :disabled="busy" @select="id => focusAfter(() => pickTarget(id), '#adv-continuation, #adv-note')" />
              <button type="button" class="back-button" :disabled="busy" @click="focusAfter(clearLine, '#adv-service, #adv-continuation')">返回选线</button>
            </div>

            <template v-if="draft.legs.length > 0 && !paths">
              <p v-for="text in choices?.notices ?? []" :key="text" class="warn" role="status">{{ text }}</p>
              <section v-if="hasContinuations" class="block" aria-labelledby="adv-continue-title">
                <h4 id="adv-continue-title">可继续的直通线路（终点 {{ endStationName }}）</h4>
                <p class="note">{{ continuationNote }}</p>
                <SearchSelect v-if="choices" id="adv-continuation" label="继续直通线路"
                  model-value=""
                  :options="choices.services.map(choice => ({
                    id: choice.service.serviceLineId,
                    label: choice.selfThrough && choice.directionLabel
                      ? `${choice.service.label} · ${choice.directionLabel}`
                      : choice.service.label,
                  }))"
                  :disabled="busy" :clearable="false" @update:model-value="id => { const choice = choices?.services.find(row => row.service.serviceLineId === id); if (choice) focusAfter(() => chooseContinuation(choice.service), '#adv-target, #adv-direction input'); }" />
              </section>
            </template>

            <div v-show="draft.legs.length > 0 && !paths">
              <SaveForm :disabled="busy" :can-save="canSave" @save="save" />
            </div>
          </template>

          <PendingList v-if="props.pending.length" :items="props.pending" :disabled="busy" @delete="remove" />

          <p v-if="busy" class="busy" role="status" aria-live="polite">正在处理，控件暂不可用。</p>
          <p v-if="saveError" class="error" role="alert">{{ saveError }}</p>
          <p v-if="error" class="error" role="alert">{{ error }}</p>
          <p v-if="notice" class="notice" role="status" aria-live="polite">{{ notice }}</p>
        </div>

        <!-- 右栏：RailLab 风格铁道竖向轨线实时预览 -->
        <aside class="adv-rail" aria-label="当前乘车径路预览">
          <div class="rail-head">
            <span class="rail-eyebrow">实时径路预览</span>
            <div v-if="summary && draft && draft.legs.length > 0" class="rail-metric">
              <strong>{{ formatLength(summary.lengthMetres) }}</strong>
              <span>{{ summary.legCount }} 段 · {{ summary.sectionIds.length }} 区间</span>
            </div>
          </div>

          <ol v-if="draft && draft.legs.length" class="selected-legs" aria-label="已选乘车段">
            <li v-for="(leg, index) in draft.legs" :key="index" class="selected-leg">
              <div class="selection-card">
                <span class="leg-meta">第 {{ index + 1 }} 段 · 已选线路</span>
                <strong class="leg-line">{{ legLineLabel(leg, index) }}</strong>
                <span class="leg-meta">出发站 → 到达站</span>
                <strong class="leg-route">{{ stationName(leg.fromStationId) }} → {{ stationName(leg.toStationId) }}<template v-if="leg.fromStationId === leg.toStationId"> · 整圈</template></strong>
              </div>
              <button v-if="index === draft.legs.length - 1" type="button" class="back-button" :disabled="busy" @click="focusAfter(back, '#adv-target, #adv-direction input')">回退一段</button>
            </li>
          </ol>

          <div v-else class="rail-empty">
            <div class="rail-guide" aria-hidden="true">
              <div class="rail-guide__step"><span class="rail-dot"></span><span>选起点站与首段线路</span></div>
              <div class="rail-guide__step"><span class="rail-dot rail-dot--hollow"></span><span>按站序选本段到达站</span></div>
              <div class="rail-guide__step"><span class="rail-dot"></span><span>直通接续或保存整条径路</span></div>
            </div>
            <p class="note">选定起终点后，这里会按铁道轨线实时展示各段接续、经过站序与累计里程；保存后可继续补填车次、车辆与席位。</p>
          </div>

          <details v-if="summary && draft && draft.legs.length > 0" class="trail-details" open>
            <summary>查看完整径路（{{ draft.legs.length }} 段）</summary>
            <ChainTrail :summary="summary" />
          </details>

          <p v-if="throughPairNote" class="rail-footnote">{{ throughPairNote }}</p>
        </aside>
      </div>
    </template>
  </section>
</template>

<style scoped>
.adv { display: grid; gap: .75rem; min-width: 0; }
.adv-grid {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(0, .92fr);
  gap: 1.5rem;
  align-items: start;
}
.adv-main { display: grid; gap: .85rem; min-width: 0; }
.adv-head { display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between; gap: .5rem 1rem; }
.adv-step-row { display: grid; gap: .35rem; }
.date-note { font-size: .8rem; color: var(--ink-3); }
h2, h4 { margin: 0; }

/* 右侧轨线预览面板 */
.adv-rail {
  position: sticky; top: 1rem;
  display: grid; gap: .9rem; min-width: 0;
  padding: 1.1rem 1.2rem;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-2);
}
.rail-head {
  display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .4rem .8rem;
  padding-bottom: .7rem; border-bottom: 1px solid var(--line);
}
.rail-eyebrow { font-size: .78rem; font-weight: 700; letter-spacing: .06em; color: var(--ink-3); }
.rail-metric { display: flex; align-items: baseline; gap: .5rem; font-variant-numeric: tabular-nums; }
.rail-metric strong { font-size: 1.25rem; font-weight: 750; color: var(--brand); }
.rail-metric span { font-size: .8rem; color: var(--ink-2); }

/* 竖向轨道时间轴（RailLab 风格：统一 px 轴线 + translateX(-50%)，任意缩放都不偏移） */
.selected-legs {
  --rail-x: 8px;
  --rail-pad: 24px;
  position: relative; display: grid; gap: .85rem;
  padding: 0 0 0 var(--rail-pad); margin: 0; list-style: none;
}
.selected-leg { position: relative; display: grid; gap: .45rem; }
.selected-leg::before {
  content: ""; position: absolute; left: calc(var(--rail-x) - var(--rail-pad)); top: 1.05rem;
  width: 11px; height: 11px; transform: translate(-50%, -50%); z-index: 1;
  border-radius: 50%; background: var(--surface); border: 2.5px solid var(--brand);
}
.selected-leg:first-child::before { background: var(--brand); }
.selected-leg:not(:last-child)::after {
  content: ""; position: absolute; left: calc(var(--rail-x) - var(--rail-pad));
  top: 1.05rem; bottom: calc(-1.05rem - .85rem); width: 2px;
  transform: translateX(-50%); background: var(--brand);
}
.selection-card {
  display: grid; gap: .18rem; padding: .8rem .95rem;
  border: 1px solid var(--brand-border); border-radius: var(--radius-1);
  background: var(--surface); box-shadow: var(--shadow-1); overflow-wrap: anywhere;
}
.leg-meta { font-size: .76rem; color: var(--ink-3); }
.leg-line { font-size: .95rem; color: var(--brand); }
.leg-route { font-size: 1rem; color: var(--ink); line-height: 1.45; }
.back-button { justify-self: start; background: var(--surface); color: var(--brand); border-color: var(--line-strong); min-height: 40px; padding: .35rem .85rem; font-size: .86rem; }
.back-button:hover:not(:disabled) { background: var(--brand-soft); }

.rail-empty { display: grid; gap: .75rem; padding: .35rem 0; }
.rail-guide {
  --rail-x: 8px;
  --rail-pad: 24px;
  position: relative; display: grid; gap: .65rem; padding-left: var(--rail-pad);
}
.rail-guide::before {
  content: ""; position: absolute; left: var(--rail-x); top: .79em; bottom: .79em; width: 2px;
  transform: translateX(-50%);
  background: repeating-linear-gradient(180deg, var(--line-strong) 0 5px, transparent 5px 9px);
}
.rail-guide__step { position: relative; font-size: .86rem; font-weight: 550; color: var(--ink-2); }
.rail-dot {
  position: absolute; left: calc(var(--rail-x) - var(--rail-pad)); top: .79em;
  width: 10px; height: 10px; transform: translate(-50%, -50%); z-index: 1;
  border-radius: 50%; background: var(--brand); border: 2px solid var(--brand);
}
.rail-dot--hollow { background: var(--surface); }
.rail-footnote {
  margin: 0; padding-top: .65rem; border-top: 1px solid var(--line);
  font-size: .78rem; color: var(--ink-3); line-height: 1.5;
}

.target-step { display: grid; gap: .65rem; }
.direction-step { display: grid; gap: .6rem; }
.direction-group { margin: 0; padding: 0; border: 0; display: grid; gap: .45rem; min-width: 0; }
.direction-group legend { padding: 0; font-size: .88rem; font-weight: 550; color: var(--ink-2); }
.direction-options { display: flex; flex-wrap: wrap; gap: .55rem; }
.direction-option {
  display: flex; align-items: center; gap: .55rem; min-height: 44px; padding: .5rem .9rem;
  border: 1px solid var(--line-strong); border-radius: var(--radius-1); background: var(--surface); cursor: pointer;
}
.direction-option.selected { border-color: var(--brand); background: var(--brand-tint); box-shadow: 0 0 0 1px var(--brand); }
.direction-option input[type="radio"] { width: 1.1rem; height: 1.1rem; min-height: 0; margin: 0; }
.direction-label { font-weight: 600; color: var(--ink); }
.direction-anchor { font-size: .82rem; color: var(--ink-2); }

.trail-details { border-top: 1px solid var(--line); padding-top: .5rem; }
summary { display: inline-flex; align-items: center; min-height: 38px; cursor: pointer; color: var(--brand); font-size: .88rem; font-weight: 600; }
.row { display: flex; flex-wrap: wrap; gap: .5rem; align-items: end; min-width: 0; }
label { font-size: .88rem; }
input, select, button { min-height: 44px; min-width: 0; max-width: 100%; font: inherit; }
.block { display: grid; gap: .5rem; min-width: 0; border-top: 1px solid var(--line); padding-top: .85rem; }
.badge {
  padding: .24rem .68rem; background: var(--surface-2); color: var(--ink-2);
  border: 1px solid var(--line); border-radius: 999px; font-size: .78rem; font-weight: 600;
  font-variant-numeric: tabular-nums; white-space: nowrap;
}
.note, .empty, .step { margin: 0; font-size: .85rem; color: var(--ink-2); overflow-wrap: anywhere; }
.step {
  justify-self: start; padding: .35rem .75rem;
  background: var(--brand-soft); color: var(--brand); border-radius: 999px;
  font-size: .83rem; font-weight: 600;
}
.warn { margin: 0; font-size: .85rem; color: var(--warn-ink); background: var(--warn-soft); border-left: 3px solid #d19b38; padding: .55rem .8rem; border-radius: 0 var(--radius-1) var(--radius-1) 0; overflow-wrap: anywhere; }
.busy, .error, .notice { margin: 0; padding: .55rem .8rem; overflow-wrap: anywhere; border-radius: 0 var(--radius-1) var(--radius-1) 0; font-size: .86rem; }
.busy { background: var(--info-soft); color: var(--info-ink); border-left: 3px solid #2f6f9f; }
.error { background: var(--danger-soft); color: var(--danger); border-left: 3px solid var(--danger); }
.notice { background: var(--ok-soft); color: var(--ok-ink); border-left: 3px solid #1c9c64; }
.busy button { margin-left: .5rem; }

@media (max-width: 960px) {
  .adv-grid { grid-template-columns: minmax(0, 1fr); gap: 1.1rem; }
  .adv-rail { position: static; }
}
@media (max-width: 520px) {
  .direction-options { flex-direction: column; align-items: stretch; }
}
</style>
