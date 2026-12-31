import { describe, expect, it } from 'vitest';
import { canShowStations } from '../../src/map/station-density';

const station = (x: number, y = 0) => ({ point: { x, y } });

describe('车站画面密度门控', () => {
  it('数百站的密集中心在全图重叠，放大至约三倍后解锁', () => {
    const stations = Array.from({ length: 400 }, (_, index) =>
      station(500 + index % 20 * 4, 280 + Math.floor(index / 20) * 4));
    expect(canShowStations(stations, 1)).toBe(false);
    expect(canShowStations(stations, 2.5)).toBe(false);
    expect(canShowStations(stations, 3)).toBe(true);
  });

  it('稀疏单线在一倍就能显示，放大画布也能让同一批站点解锁', () => {
    const line = Array.from({ length: 24 }, (_, index) => station(index * 25));
    expect(canShowStations(line, 1)).toBe(true);
    const dense = Array.from({ length: 24 }, (_, index) => station(index * 4));
    expect(canShowStations(dense, 1)).toBe(false);
    expect(canShowStations(dense.map(({ point }) => station(point.x * 3)), 1)).toBe(true);
  });

  it('以可见点的实际间距判定，八单位边界可显示', () => {
    expect(canShowStations([station(0), station(8)], 1)).toBe(true);
    expect(canShowStations([station(0), station(7.9)], 1)).toBe(false);
    expect(canShowStations([station(0), station(7.9)], 2)).toBe(true);
  });

  it('允许恰好两成的局部同址点，明显拥挤则拒绝', () => {
    const sparse = Array.from({ length: 8 }, (_, index) => station(100 + index * 20));
    expect(canShowStations([station(0), station(0), ...sparse], 1)).toBe(true);
    expect(canShowStations([station(0), station(0), station(0), ...sparse.slice(1)], 1)).toBe(false);
  });

  it('空范围不可显示，单站可显示，无效缩放不可显示', () => {
    expect(canShowStations([], 1)).toBe(false);
    expect(canShowStations([station(0)], 1)).toBe(true);
    for (const scale of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(canShowStations([station(0)], scale)).toBe(false);
    }
  });
});
