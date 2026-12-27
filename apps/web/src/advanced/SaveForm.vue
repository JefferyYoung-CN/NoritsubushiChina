<script setup lang="ts">
/**
 * 保存前仅收集可选备注；车辆与 15 项乘车信息在写入成功后补录。
 */
import { ref } from 'vue';

defineProps<{ disabled?: boolean; canSave: boolean }>();
const emit = defineEmits<{ save: [meta: { readonly note: string }] }>();

const note = ref('');
</script>

<template>
  <section class="save" aria-labelledby="adv-save">
    <h4 id="adv-save">保存为一条记录</h4>
    <form class="row" @submit.prevent="emit('save', { note: note.trim() })">
      <div class="note-field">
        <label for="adv-note">备注（可选）</label>
        <input id="adv-note" v-model="note" maxlength="2000" placeholder="例如：车次印象、换乘备忘…" :disabled="disabled" aria-describedby="adv-save-note" />
      </div>
      <button type="submit" class="primary" :disabled="disabled || !canSave">保存</button>
    </form>
    <p id="adv-save-note" class="note">整条乘车径路保存为一条记录。</p>
  </section>
</template>

<style scoped>
.save { display: grid; gap: .5rem; min-width: 0; border-top: 1px solid var(--line); padding-top: .9rem; }
h4 { margin: 0; font-size: .95rem; color: var(--ink); }
.row { display: flex; flex-wrap: wrap; gap: .6rem; align-items: end; min-width: 0; }
.note-field { flex: 1 1 16rem; display: grid; gap: .25rem; min-width: 0; }
label { font-size: .86rem; font-weight: 550; color: var(--ink); }
input, button { min-height: 44px; min-width: 0; max-width: 100%; font: inherit; }
input { width: 100%; padding: 0 .75rem; }
button.primary { min-width: 7.5rem; }
.note { margin: 0; font-size: .82rem; color: var(--ink-3); overflow-wrap: anywhere; }
</style>
