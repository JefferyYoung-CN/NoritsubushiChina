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
  <footer>
    <div class="footer-row">
      <div class="footer-meta">
        <!-- ODbL 署名固定可见：无论数据是否加载完成，页脚都给出完整文案与可达链接。 -->
        <p class="app-attribution">{{ attributionPrefix }}<a :href="copyrightUrl" rel="noreferrer noopener" target="_blank">{{ copyrightUrl }}</a></p>
        <p v-if="coordinateTableHref || sectionGeometryTableHref" class="app-attribution footer-downloads">
          坐标采用 WGS-84，按 ODbL 1.0 公开：<a v-if="coordinateTableHref" :href="coordinateTableHref" download data-asset="coordinates">下载坐标表</a>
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
