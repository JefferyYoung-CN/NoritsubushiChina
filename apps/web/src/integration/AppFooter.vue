<script setup lang="ts">
import { APP_VERSION, formatDataVersion } from '../feedback/app-version';
import FeedbackLink from '../feedback/FeedbackLink.vue';
import type { InputOverview } from '../input';

defineProps<{
  attributionPrefix: string;
  copyrightUrl: string;
  coordinateTableHref: string | null;
  sectionGeometryTableHref: string | null;
  overview: InputOverview | null;
  pageTitle: string;
  feedbackErrorCode: string | null;
}>();
</script>

<template>
  <aside class="usage" aria-labelledby="usage-title">
    <h2 id="usage-title">使用范围</h2>
    <div class="usage__grid">
      <p>本页用于内部数据与工程验证，尚不具备正式发布条件。记录、统计、备份、乘车记录与地图功能仍需人工验收。</p>
      <p>坐标采用 WGS-84，数据遵循 <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>；地图的实际呈现仍需人工验收。</p>
      <p>单写者约束：同一浏览器请只开一个标签页编辑；多标签页并发写入与跨会话幂等当前不做保证。</p>
    </div>
  </aside>
  <footer>
    <div class="footer-row">
      <div class="footer-meta">
        <!-- ODbL 署名固定可见：无论数据是否加载完成，页脚都给出完整文案与可达链接。 -->
        <p class="app-attribution">{{ attributionPrefix }}<a :href="copyrightUrl" rel="noreferrer noopener" target="_blank">{{ copyrightUrl }}</a></p>
        <p v-if="coordinateTableHref || sectionGeometryTableHref" class="app-attribution footer-downloads">
          坐标数据按 ODbL 1.0 公开：<a v-if="coordinateTableHref" :href="coordinateTableHref" download data-asset="coordinates">下载坐标表</a>
          <a v-if="sectionGeometryTableHref" :href="sectionGeometryTableHref" download data-asset="section-geometry">下载线形表（ODbL）</a>
        </p>
      </div>
      <span class="footer-tag">
        程序 {{ APP_VERSION }}
        <template v-if="overview">· 线网数据 {{ formatDataVersion(overview.sourceKind, overview.snapshotAsOf) }}</template>
      </span>
    </div>
    <FeedbackLink :snapshot-id="overview?.snapshotId ?? null" :page="pageTitle" :error-code="feedbackErrorCode" />
  </footer>
</template>
