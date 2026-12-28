import { ref } from 'vue';

type Point = { x: number; y: number };
type ClientPoint = Pick<MouseEvent, 'clientX' | 'clientY' | 'currentTarget'>;

/** 指针只影响视口，站点选择仍由组件的点击与键盘事件处理。 */
export function useMapGestures(options: {
  localPoint: (event: ClientPoint) => Point;
  pan: (x: number, y: number) => void;
  zoom: (factor: number, x: number, y: number) => void;
}) {
  const pointers = new Map<number, Point>();
  const dragging = ref(false);
  let drag: { client: Point; local: Point } | null = null;
  let pinch: { center: Point; distance: number } | null = null;
  let suppressClick = false;
  const pointAt = (point: Point, event: PointerEvent) => options.localPoint({
    clientX: point.x, clientY: point.y, currentTarget: event.currentTarget,
  });
  function measurePinch(event: PointerEvent) {
    const [a, b] = pointers.values();
    return {
      center: pointAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, event),
      distance: Math.hypot(a.x - b.x, a.y - b.y),
    };
  }
  const capture = (event: PointerEvent) => {
    const svg = event.currentTarget as SVGSVGElement;
    for (const id of pointers.keys()) if (!svg.hasPointerCapture(id)) svg.setPointerCapture(id);
  };

  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0 || pointers.has(event.pointerId)) return;
    if (!pointers.size) suppressClick = false;
    const client = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, client);
    if (pointers.size === 1) drag = { client, local: pointAt(client, event) };
    else {
      drag = null;
      pinch = measurePinch(event);
      suppressClick = true;
      dragging.value = true;
      capture(event);
    }
  }

  function pointerMove(event: PointerEvent): void {
    if (!pointers.has(event.pointerId) || ![event.clientX, event.clientY].every(Number.isFinite)) return;
    const client = { x: event.clientX, y: event.clientY };
    pointers.set(event.pointerId, client);
    if (pinch) {
      const previous = pinch;
      pinch = measurePinch(event);
      const { center, distance } = pinch;
      // 先随中点平移，再绕当前中点缩放，使原中点下的地图位置跟随双指。
      options.pan(center.x - previous.center.x, center.y - previous.center.y);
      if (previous.distance > 0 && distance > 0) options.zoom(distance / previous.distance, center.x, center.y);
    } else if (drag) {
      if (!suppressClick && Math.hypot(client.x - drag.client.x, client.y - drag.client.y) < 5) return;
      const local = pointAt(client, event);
      options.pan(local.x - drag.local.x, local.y - drag.local.y);
      drag.local = local;
      suppressClick = true;
      dragging.value = true;
      capture(event);
    }
  }

  function pointerEnd(event: PointerEvent): void {
    // 触摸从站点的隐式捕获转交 SVG 时，子元素的 lostpointercapture 会冒泡。
    if (event.type === 'lostpointercapture' && event.target !== event.currentTarget) return;
    if (!pointers.delete(event.pointerId)) return;
    const svg = event.currentTarget as SVGSVGElement;
    if (svg.hasPointerCapture(event.pointerId)) svg.releasePointerCapture(event.pointerId);
    const remaining = pointers.values().next().value;
    pinch = pointers.size >= 2 ? measurePinch(event) : null;
    drag = pointers.size === 1 && remaining ? { client: remaining, local: pointAt(remaining, event) } : null;
    dragging.value = pointers.size > 0 && suppressClick;
  }

  function pointerLeave(event: PointerEvent): void {
    if (!suppressClick) pointerEnd(event);
  }

  function guardClick(event: MouseEvent): void {
    // 保持到下一次新手势，覆盖两根指针分别松开后可能产生的点击。
    if (suppressClick && event.detail !== 0) { event.stopPropagation(); event.preventDefault(); }
  }

  return { dragging, pointerDown, pointerMove, pointerEnd, pointerLeave, guardClick };
}
