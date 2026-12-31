import { decodeSectionGeometryTable, verifySectionGeometryBinding } from '../../../../packages/application/section-geometry.mjs';
import type { TransitNetwork } from '../../../../packages/application/reader.mjs';
import type { SectionGeometryLayer } from '../network-loader';
import { readonlyMap } from './readonly-map';

export interface GeometrySource {
  readonly network: TransitNetwork;
  readonly reference: { readonly url: string; readonly sha256: string } | null;
}

/** Geometry is an optional drawing input, with a separate request and retry lifecycle. */
export function createNetworkGeometry(read: (url: string, signal: AbortSignal) => Promise<string>) {
  const sources = new Map<string, GeometrySource>();
  const loaded = new Map<string, SectionGeometryLayer>();
  const pending = new Map<string, { promise: Promise<SectionGeometryLayer | null>; signal: AbortSignal }>();
  const controllers = new Set<AbortController>();
  let disposed = false;
  return {
    sources,
    loaded,
    load(snapshotId: string, signal?: AbortSignal): Promise<SectionGeometryLayer | null> {
      if (disposed || signal?.aborted) return Promise.reject(new DOMException('Request aborted', 'AbortError'));
      const cached = loaded.get(snapshotId);
      if (cached) return Promise.resolve(cached);
      const source = sources.get(snapshotId);
      if (!source) return Promise.reject(Object.assign(new Error('未知线网快照'), { code: 'E_SNAPSHOT' }));
      if (!source.reference) return Promise.resolve(null);
      const inflight = pending.get(snapshotId);
      if (inflight && !inflight.signal.aborted) return inflight.promise;
      const controller = new AbortController();
      controllers.add(controller);
      const abort = () => controller.abort();
      signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(abort, 15_000);
      const reference = source.reference;
      const task = (async () => {
        const text = await read(reference.url, controller.signal);
        const table = await decodeSectionGeometryTable(text, reference.sha256);
        const sections = readonlyMap(Object.entries(verifySectionGeometryBinding(source.network, table)));
        if (disposed || controller.signal.aborted) throw new DOMException('Request aborted', 'AbortError');
        const layer = Object.freeze({ sections, ...reference, sectionCount: table.sections.length });
        loaded.set(snapshotId, layer);
        return layer;
      })().finally(() => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        controllers.delete(controller);
        if (pending.get(snapshotId)?.promise === task) pending.delete(snapshotId);
      });
      pending.set(snapshotId, { promise: task, signal: controller.signal });
      return task;
    },
    dispose() {
      disposed = true;
      for (const controller of controllers) controller.abort();
      sources.clear();
      loaded.clear();
    },
  };
}
