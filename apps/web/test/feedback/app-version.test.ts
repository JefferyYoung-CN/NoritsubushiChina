import { expect, test } from 'vitest';
import { APP_VERSION, DATA_VERSION, formatDataVersion } from '../../src/feedback/app-version';

test('真实线网和回归子集共用发布版本，独立于快照检查日', () => {
  expect(APP_VERSION).toBe('alpha.02');
  expect(DATA_VERSION).toBe('2026.12.02');
  expect(formatDataVersion('real-internal-test', '2026-10-27')).toBe(DATA_VERSION);
  expect(formatDataVersion('real-regression')).toBe(DATA_VERSION);
});

test('模拟数据标出快照月份，日期缺失或格式不符时只标明模拟', () => {
  expect(formatDataVersion('simulated', '2024-03-15')).toBe('模拟（2024.03）');
  expect(formatDataVersion('simulated')).toBe('模拟数据');
  expect(formatDataVersion('simulated', '2024-03')).toBe('模拟数据');
});
