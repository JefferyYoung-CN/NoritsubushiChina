<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import VehicleFields from '../advanced/VehicleFields.vue';
import VehicleAssociation from '../advanced/VehicleAssociation.vue';
import RideDetailsFields from '../advanced/RideDetailsFields.vue';
import { formatRideDuration } from '../advanced/ride-duration';
import RecordsPagination from './RecordsPagination.vue';
import {
  compactRideDetails,
  filledRideDetailGroups,
  hasVehicleDetails,
  rideDetailsToForm,
  trimVehicleDetails,
  validateRideDetailsForm,
  type RideDetailsForm,
  type RideDetailsFormErrors,
} from '../advanced/ride-details';
import type { RecordMetadata, VehicleDetails, VehicleRef } from '../../../../packages/application/records.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import { summarizeRecords, type RecordLayer, type RecordSummary, type RecordSummaryInput } from './record-commands';
import { sortRecords, type RecordSortBy, type RecordSortDir } from './record-sort';

export interface RecordEditFeedback {
  readonly seq: number;
  readonly layer: RecordLayer;
  readonly id: string;
  readonly ok: boolean;
  readonly message: string;
}

const props = defineProps<{
  network: TransitNetwork;
  facts: { readonly basic: readonly RecordSummaryInput[]; readonly advanced: readonly RecordSummaryInput[] };
  busy?: boolean;
  editFeedback?: RecordEditFeedback | null;
}>();
const emit = defineEmits<{
  remove: [layer: RecordLayer, id: string];
  edit: [layer: RecordLayer, id: string, patch: RecordMetadata];
}>();
/** 查看记录页默认展示乘车记录；补录（原基础记录）仍在同一页，只是不再是默认层。 */
const layer = ref<RecordLayer>('advanced');
const sortBy = ref<RecordSortBy>('recordedOrder');
const sortDir = ref<RecordSortDir>('desc');
/** 乘车记录的路径细节按记录展开，默认收起，避免长列表一次铺满。 */
const expanded = ref(new Set<string>());
function toggleDetails(id: string): void {
  if (expanded.value.has(id)) {
    expanded.value.delete(id);
    if (editing.value?.id === id) closeEdit(false);
  } else expanded.value.add(id);
}
function mileageText(record: { readonly details?: { readonly mileageMetres: number | null } }): string {
  const metres = record.details?.mileageMetres;
  if (typeof metres !== 'number') return '未记录（缺少里程信息）';
  return `${(metres / 1000).toFixed(2)} 公里`;
}
const deleteTarget = ref<{ layer: RecordLayer; id: string } | null>(null);
const editing = ref<{
  layer: RecordLayer;
  id: string;
  occurredOn: string;
  cityId: string | null;
  note: string;
  vehicle: string;
  vehicleDetails: VehicleDetails;
  vehicleRef: VehicleRef | undefined;
  rideDetails: RideDetailsForm;
  hadRideDetails: boolean;
  fareBadInput: boolean;
  validationErrors: RideDetailsFormErrors;
  validationMessage: string;
} | null>(null);
const editError = ref<{ layer: RecordLayer; id: string; message: string } | null>(null);
const savedNotice = ref<{ layer: RecordLayer; id: string; message: string } | null>(null);

async function startEdit(record: RecordSummary): Promise<void> {
  editError.value = null;
  if (savedNotice.value && rowKey(savedNotice.value) === rowKey(record)) savedNotice.value = null;
  editing.value = {
    layer: record.layer,
    id: record.id,
    occurredOn: record.onDate,
    cityId: record.cityId,
    note: record.note,
    vehicle: record.vehicle,
    vehicleRef: record.vehicleRef && { ...record.vehicleRef },
    vehicleDetails: { ...(record.vehicleDetails ?? { model: '', number: '', formation: '' }) },
    rideDetails: rideDetailsToForm(record.rideDetails, record.onDate),
    hadRideDetails: record.rideDetails !== undefined && Object.keys(record.rideDetails).length > 0,
    fareBadInput: false,
    validationErrors: {},
    validationMessage: '',
  };
  if (record.layer === 'advanced') {
    await nextTick();
    section.value?.querySelector<HTMLInputElement>('.edit-form input')?.focus();
  }
}
function clearEditingErrors(): void {
  editError.value = null;
  if (!editing.value) return;
  editing.value.validationErrors = {};
  editing.value.validationMessage = '';
}
function closeEdit(restoreFocus = false): void {
  const target = editing.value && { layer: editing.value.layer, id: editing.value.id };
  editing.value = null;
  editError.value = null;
  if (restoreFocus && target) void focusEditButton(target);
}
function submitEdit(): void {
  const current = editing.value;
  if (!current || props.busy) return;
  editError.value = null;
  if (current.layer === 'basic') {
    emit('edit', 'basic', current.id, { note: current.note });
    return;
  }
  const validation = validateRideDetailsForm(current.rideDetails, current.occurredOn, { fareBadInput: current.fareBadInput });
  if (validation.message) {
    current.validationErrors = validation.errors;
    current.validationMessage = validation.message;
    return;
  }
  current.validationErrors = {};
  current.validationMessage = '';
  const ride = compactRideDetails(current.rideDetails, current.occurredOn);
  const includeRide = Object.keys(ride).length > 0 || current.hadRideDetails;
  if (Object.keys(ride).length > 0) current.hadRideDetails = true;
  emit('edit', 'advanced', current.id, {
    note: current.note,
    vehicle: current.vehicle,
    ...(current.vehicleRef ? { vehicleRef: { ...current.vehicleRef } } : {}),
    vehicleDetails: trimVehicleDetails(current.vehicleDetails),
    ...(includeRide ? { rideDetails: ride } : {}),
  });
}
const section = ref<HTMLElement | null>(null);
const confirmButton = ref<HTMLButtonElement | null>(null);
const deleteButtons = new Map<string, HTMLButtonElement>();
const editButtons = new Map<string, HTMLButtonElement>();
/** 确认按钮在 v-for 内：Vue 3 模板 ref 会收成数组，所以用函数 ref 记录实际元素。 */
function trackConfirm(element: unknown): void {
  confirmButton.value = element instanceof HTMLButtonElement ? element : null;
}
/** 删除目标被 v-if 换成确认区后，原「删除」按钮会消失，因此按记录键记住可复位的元素。 */
function rowKey(record: { layer: RecordLayer; id: string }): string {
  return `${record.layer}:${record.id}`;
}
function trackDelete(record: { layer: RecordLayer; id: string }, element: unknown): void {
  if (element instanceof HTMLButtonElement) deleteButtons.set(rowKey(record), element);
  else deleteButtons.delete(rowKey(record));
}
function trackEdit(record: { layer: RecordLayer; id: string }, element: unknown): void {
  if (element instanceof HTMLButtonElement) editButtons.set(rowKey(record), element);
  else editButtons.delete(rowKey(record));
}
async function restoreFocus(record: { layer: RecordLayer; id: string }): Promise<void> {
  await nextTick();
  const button = deleteButtons.get(rowKey(record));
  if (button?.isConnected) button.focus();
  else section.value?.focus();
}
async function focusEditButton(record: { layer: RecordLayer; id: string }): Promise<void> {
  await nextTick();
  const button = editButtons.get(rowKey(record));
  if (button?.isConnected) button.focus();
  else section.value?.focus();
}
const pageSize = ref(20);
const page = ref(1);
const sorted = computed(() => sortRecords(props.facts[layer.value], sortBy.value, sortDir.value));
const pageCount = computed(() => Math.max(1, Math.ceil(sorted.value.length / pageSize.value)));
watch([layer, sortBy, sortDir, pageSize], () => { page.value = 1; });
watch(pageCount, count => { page.value = Math.min(page.value, count); });
const summaries = computed(() => {
  const start = (page.value - 1) * pageSize.value;
  const rows = sorted.value.slice(start, start + pageSize.value);
  return summarizeRecords({
    basic: layer.value === 'basic' ? rows : [],
    advanced: layer.value === 'advanced' ? rows : [],
  }, props.network);
});
const records = computed(() => summaries.value.map(record => {
  const open = record.layer === 'advanced' && expanded.value.has(record.id);
  return {
    ...record, open,
    duration: open ? formatRideDuration(record.onDate, record.rideDetails) : null,
    groups: open ? filledRideDetailGroups(record.rideDetails) : [],
  };
}));
watch(layer, () => { deleteTarget.value = null; editing.value = null; editError.value = null; savedNotice.value = null; });
watch(() => props.editFeedback, (feedback) => {
  if (!feedback) {
    editError.value = null;
    savedNotice.value = null;
    return;
  }
  if (feedback.ok) {
    if (editing.value && editing.value.layer === feedback.layer && editing.value.id === feedback.id) {
      // 修改上车时间可能改变排序，跟到该条记录所在页再恢复焦点。
      if (feedback.layer === 'advanced' && sortBy.value === 'rideTime') {
        const index = sorted.value.findIndex(row => row.id === feedback.id);
        if (index >= 0) page.value = Math.floor(index / pageSize.value) + 1;
      }
      editing.value = null;
      void focusEditButton(feedback);
    }
    editError.value = null;
    savedNotice.value = { layer: feedback.layer, id: feedback.id, message: feedback.message };
  } else {
    savedNotice.value = null;
    editError.value = { layer: feedback.layer, id: feedback.id, message: feedback.message };
  }
});
async function askDelete(record: { layer: RecordLayer; id: string }): Promise<void> {
  deleteTarget.value = record;
  await nextTick();
  confirmButton.value?.focus();
}
/**
 * 取消是静默路径：确认区被换回「删除」按钮，焦点回来了但没有任何语句说明取消已生效。
 * 用常驻实时区域补一句；同一句连读两次不会被播报，所以先清空再写入，并用序号防止连点错序。
 */
const cancelNotice = ref('');
let cancelNoticeToken = 0;
async function cancelDelete(): Promise<void> {
  const target = deleteTarget.value;
  deleteTarget.value = null;
  cancelNotice.value = '';
  const token = ++cancelNoticeToken;
  await nextTick();
  if (token === cancelNoticeToken) cancelNotice.value = '已取消删除，记录未变动。';
  if (target) await restoreFocus(target);
}
async function confirmDelete(): Promise<void> {
  const target = deleteTarget.value;
  if (!target) return;
  emit('remove', target.layer, target.id);
  deleteTarget.value = null;
  // 确认后记录行会被父级异步卸载：此刻行内「删除」按钮还连着，先聚焦它会在卸载后丢到 BODY。
  // 因此确认路径只落回持久的 section；取消路径仍由 restoreFocus 回到行内按钮。
  await nextTick();
  section.value?.focus();
}
</script>
<template>
  <section ref="section" class="records" aria-labelledby="saved-title" tabindex="-1">
    <div class="section-head">
      <h2 id="saved-title">已保存的记录</h2>
    </div>
    <p class="sr-only" role="status" aria-live="polite">{{ cancelNotice }}</p>
    <div role="group" aria-label="记录类型" class="layers">
      <button type="button" :aria-pressed="layer === 'advanced'" @click="layer = 'advanced'">乘车记录</button>
      <button type="button" :aria-pressed="layer === 'basic'" @click="layer = 'basic'">补录</button>
    </div>
    <div class="sort-controls" role="group" aria-label="记录排序">
      <div class="sort-options">
        <button type="button" :aria-pressed="sortBy === 'rideTime'" :disabled="busy" @click="sortBy = 'rideTime'">乘车时间</button>
        <button type="button" :aria-pressed="sortBy === 'recordedOrder'" :disabled="busy" @click="sortBy = 'recordedOrder'">记录时间</button>
      </div>
      <button type="button" class="quiet" :disabled="busy" :aria-label="`当前${sortDir === 'desc' ? '降序，切换为升序' : '升序，切换为降序'}`"
        @click="sortDir = sortDir === 'desc' ? 'asc' : 'desc'">{{ sortDir === 'desc' ? '降序 ↓' : '升序 ↑' }}</button>
    </div>
    <h3 class="count">已保存（{{ sorted.length }} 条）</h3>
    <RecordsPagination v-model:page="page" v-model:page-size="pageSize"
      :page-count="pageCount" :total-count="sorted.length" :busy="busy" />
    <p v-if="records.length === 0" class="empty">当前类型尚无记录。可以到「乘车记录」或「补录」保存一次乘车。</p>
    <ul v-else class="list">
      <li
        v-for="record in records"
        :key="rowKey(record)"
        :class="{ 'is-recently-saved': savedNotice && rowKey(savedNotice) === rowKey(record) }"
      >
        <p v-if="savedNotice && rowKey(savedNotice) === rowKey(record)" class="record-saved-banner" role="status">
          <span aria-hidden="true">✓</span>
          <span>{{ savedNotice.message }}</span>
        </p>
        <div class="record-content">
          <div class="record-top">
            <div class="record-heading">
              <span class="badge" :class="{ 'badge--basic': record.layer === 'basic' }">{{ record.layer === 'basic' ? '补录' : '乘车' }}</span>
              <strong class="endpoints">{{ record.endpoints }}</strong>
            </div>
            <time class="date" :datetime="record.onDate">{{ record.onDate }}</time>
          </div>
          <p class="record-line">线路：{{ record.lineNames.length ? record.lineNames.join(' → ') : '未提供' }}</p>
          <p v-if="record.note" class="record-note">{{ record.note }}</p>
          <template v-if="record.layer === 'advanced'">
            <p v-if="record.vehicle" class="record-note">原车辆信息：{{ record.vehicle }}</p>
            <p v-if="hasVehicleDetails(record.vehicleDetails)" class="record-note">车型：{{ record.vehicleDetails!.model || '未填写' }} · 车号：{{ record.vehicleDetails!.number || '未填写' }} · 编成号：{{ record.vehicleDetails!.formation || '未填写' }}</p>
            <VehicleAssociation v-if="record.vehicleRef" lazy :vehicle-ref="record.vehicleRef" :city-id="record.cityId" :occurred-on="record.onDate" />
          </template>
        </div>
        <div class="record-actions">
          <button v-if="record.layer === 'advanced'" type="button" class="quiet details-toggle" :aria-expanded="record.open"
            :disabled="busy" @click="toggleDetails(record.id)">{{ record.open ? '收起详情' : '查看详情' }}</button>
          <div v-if="deleteTarget && rowKey(deleteTarget) === rowKey(record)" class="confirm" role="group"
            aria-label="确认删除记录" @keydown.esc.prevent="cancelDelete">
            <p>确认删除这条记录？</p>
            <button :ref="trackConfirm" type="button" class="danger" :disabled="busy" @click="confirmDelete">确认删除</button>
            <button type="button" class="quiet" :disabled="busy" @click="cancelDelete">取消</button>
          </div>
          <!-- 视觉文案保持「删除」；多条记录时把端点与日期放进可访问名，读屏才分得清删哪一条。 -->
          <button v-else :ref="element => trackDelete(record, element)" type="button" class="quiet" :disabled="busy"
            :aria-label="`删除 ${record.endpoints} ${record.onDate} 的记录`" @click="askDelete(record)">删除</button>
          <button v-if="record.layer === 'basic'" :ref="element => trackEdit(record, element)"
            type="button" class="quiet" :disabled="busy" @click="startEdit(record)">编辑备注</button>
        </div>
        <div v-if="record.open || (editing && rowKey(editing) === rowKey(record))" :class="{ 'record-details': record.open }">
          <template v-if="record.open">
            <p>里程：{{ mileageText(record) }}</p>
            <p>途经站：{{ record.details?.viaStations.length ? record.details.viaStations.join(' → ') : '无途经站' }}</p>
            <p v-if="record.duration !== null">乘车时长：{{ record.duration }}</p>
          </template>
          <form v-if="editing && rowKey(editing) === rowKey(record)" class="edit-form" novalidate @submit.prevent="submitEdit">
            <label>备注<input v-model="editing.note" maxlength="2000" :disabled="busy" @input="clearEditingErrors" /></label>
            <RideDetailsFields
              v-if="editing.layer === 'advanced'"
              v-model="editing.rideDetails"
              :occurred-on="editing.occurredOn"
              :disabled="busy"
              :errors="editing.validationErrors"
              @update:model-value="clearEditingErrors"
              @update:fare-bad-input="val => { editing!.fareBadInput = val; clearEditingErrors(); }"
            >
              <template #vehicle>
                <VehicleFields v-model="editing.vehicleDetails" v-model:vehicle-ref="editing.vehicleRef" :occurred-on="editing.occurredOn" :city-id="editing.cityId" :disabled="busy" @update:model-value="clearEditingErrors" />
              </template>
            </RideDetailsFields>
            <div class="edit-actions">
              <button type="submit" class="primary" :disabled="busy">{{ busy ? '正在保存…' : '保存修改' }}</button>
              <button type="button" class="quiet" :disabled="busy" @click="closeEdit(true)">关闭编辑</button>
              <p class="edit-feedback" :class="{ 'is-error': editing.validationMessage || (editError && rowKey(editError) === rowKey(record)) }" role="alert">{{ editing.validationMessage || (editError && rowKey(editError) === rowKey(record) ? editError.message : '') }}</p>
            </div>
          </form>
          <template v-else>
            <div v-if="record.groups.length" class="ride-details-groups">
              <div v-for="group in record.groups" :key="group.title" class="ride-details-group">
                <p class="ride-details-group-title">{{ group.title }}</p>
                <dl class="ride-details-list">
                  <div v-for="entry in group.entries" :key="entry.key" class="ride-details-item">
                    <dt>{{ entry.label }}</dt>
                    <dd>{{ entry.value }}</dd>
                  </div>
                </dl>
              </div>
            </div>
            <button :ref="element => trackEdit(record, element)" type="button" class="quiet"
              :disabled="busy" @click="startEdit(record)">编辑备注与乘车信息</button>
          </template>
        </div>
      </li>
    </ul>
  </section>
</template>
<style scoped>
.records { display: grid; gap: .9rem; min-width: 0; }
h2, h3 { margin: 0; }
.count { font-size: .88rem; color: var(--ink-3); font-weight: 600; }
.sort-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
.sort-controls > button { min-height: 38px; padding: .3rem .75rem; }
:is(.layers, .sort-options) {
  display: inline-flex; gap: .25rem; padding: .22rem;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-1); width: fit-content;
}
:is(.layers, .sort-options) button {
  min-height: 38px; padding: .3rem .95rem; border: 1px solid transparent; border-radius: 6px;
  background: transparent; color: var(--ink-2); font-size: .88rem; font-weight: 550;
}
:is(.layers, .sort-options) button:hover:not(:disabled) { background: var(--brand-soft); border-color: transparent; color: var(--brand); }
:is(.layers, .sort-options) button[aria-pressed="true"] {
  background: var(--surface); border-color: var(--line); color: var(--brand); font-weight: 650;
  box-shadow: var(--shadow-1);
}
label { font-size: .88rem; font-weight: 550; }
input { width: 100%; min-width: 0; min-height: 44px; padding: 0 .75rem; }
.empty {
  color: var(--ink-2); font-size: .9rem; padding: 1.35rem 1rem; text-align: center;
  background: var(--surface-2); border: 1px dashed var(--line-strong); border-radius: var(--radius-2);
}
.record-content { display: grid; gap: .35rem; min-width: 0; overflow-wrap: anywhere; }
.record-top { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: .3rem .85rem; }
.record-heading { display: flex; align-items: baseline; gap: .5rem; min-width: 0; }
.endpoints { font-size: 1.06rem; font-weight: 700; line-height: 1.4; color: var(--ink); }
.date { font-size: .82rem; font-weight: 600; color: var(--ink-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.record-line, .record-note { margin: 0; font-size: .88rem; line-height: 1.55; color: var(--ink-2); }
.record-note { white-space: pre-wrap; }
.record-details {
  display: grid; min-width: 0; gap: .5rem; padding: .75rem .9rem; overflow-wrap: anywhere;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-1);
}
.record-details > p, .ride-details-group-title { margin: 0; font-size: .86rem; line-height: 1.55; color: var(--ink-2); }
.record-details > button { justify-self: start; min-height: 44px; }
.record-details > .edit-form { padding: 0; border: 0; }
.ride-details-groups { display: grid; gap: .55rem; border-top: 1px solid var(--line); padding-top: .5rem; }
.ride-details-group { display: grid; gap: .25rem; }
.ride-details-group-title { margin: 0; font-size: .8rem; font-weight: 700; color: var(--brand); }
.ride-details-list { display: grid; gap: .25rem .9rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); margin: 0; }
.ride-details-item { display: flex; flex-wrap: wrap; gap: .2rem; font-size: .84rem; color: var(--ink-2); }
.ride-details-item dt { font-weight: 600; color: var(--ink); }
.ride-details-item dt::after { content: '：'; }
.ride-details-item dd { margin: 0; overflow-wrap: anywhere; }
.list { list-style: none; margin: 0; padding: 0; display: grid; gap: .75rem; }
.list li {
  display: grid; gap: .55rem; padding: 1rem 1.15rem;
  background: var(--surface); border: 1px solid var(--line); border-left: 3.5px solid var(--brand);
  border-radius: var(--radius-2); box-shadow: var(--shadow-1); min-width: 0;
}
.list li.is-recently-saved { border-color: var(--ok-border); border-left: 4px solid var(--ok-ink); }
.record-saved-banner {
  display: flex; align-items: center; gap: .4rem; margin: 0; padding: .45rem .75rem;
  border-radius: var(--radius-1); background: var(--ok-soft); color: var(--ok-ink);
  font-size: .85rem; font-weight: 600; border: 1px solid var(--ok-border); overflow-wrap: anywhere;
}
.badge {
  display: inline-block; flex-shrink: 0; padding: .08rem .48rem;
  background: var(--brand-soft); color: var(--brand); border-radius: 5px; font-size: .74rem; font-weight: 700;
}
.badge--basic { background: var(--surface-2); color: var(--ink-2); border: 1px solid var(--line); }
.record-actions {
  display: flex; flex-wrap: wrap; justify-content: flex-end; gap: .3rem;
  padding-top: .45rem; border-top: 1px solid var(--line);
}
.record-actions > button {
  min-height: 34px; padding: .2rem .65rem; font-size: .82rem; color: var(--ink-2);
  background: transparent; border-color: transparent; border-radius: 6px;
}
.record-actions > .details-toggle {
  margin-right: auto; font-weight: 600; color: var(--brand); background: var(--brand-soft);
}
.record-actions > button:hover:not(:disabled) { color: var(--brand); background: var(--brand-soft); }
.record-actions > button:disabled { opacity: .55; cursor: default; }
.confirm {
  flex-basis: 100%; display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem;
  padding: .75rem .9rem; background: var(--danger-soft); border: 1px solid var(--danger-border); border-radius: var(--radius-1);
}
.confirm p { flex-basis: 100%; margin: 0; color: var(--danger); font-size: .86rem; font-weight: 550; }
.edit-form {
  display: grid; min-width: 0; gap: .5rem; padding: .6rem;
  background: var(--surface-2); border: 1px solid var(--line); border-radius: var(--radius-1);
}
.edit-form label { display: grid; gap: .25rem; }
.edit-actions {
  display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .65rem;
  position: sticky; bottom: 0; z-index: 1;
  padding-block: .5rem; background: var(--surface-2); border-top: 1px solid var(--line-strong);
}
.edit-actions button { min-height: 44px; }
.edit-feedback { margin: 0; padding: .45rem .7rem; border-radius: var(--radius-1); font-size: .86rem; font-weight: 600; overflow-wrap: anywhere; }
.edit-feedback.is-error { color: var(--danger); background: var(--danger-soft); border: 1px solid var(--danger-border); border-left: 4px solid var(--danger); }
button { cursor: pointer; }
@media (max-width: 600px) { .record-actions > button { min-height: 44px; } }
</style>
