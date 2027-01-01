import { describe, expect, test } from 'vitest';
import { calculateRideDuration, formatRideDuration } from '../../src/advanced/ride-duration';

describe('乘车时长', () => {
  test.each([
    ['同日', '2026-10-30', '08:15', '09:40', undefined, 85, '1 小时 25 分钟'],
    ['跨日', '2026-10-30', '23:45', '01:00', '2026-10-31', 75, '1 小时 15 分钟'],
    ['整小时', '2026-10-30', '08:00', '10:00', '', 120, '2 小时'],
    ['不足一小时', '2026-10-30', '08:00', '08:35', undefined, 35, '35 分钟'],
    ['跨月', '2026-10-31', '23:59', '00:01', '2026-11-01', 2, '2 分钟'],
    ['闰日', '2024-02-28', '23:00', '01:00', '2024-02-29', 120, '2 小时'],
    ['夏令时切换日', '2026-03-08', '01:30', '03:30', undefined, 120, '2 小时'],
    ['两位数年份', '0099-12-31', '23:00', '01:00', '0100-01-01', 120, '2 小时'],
  ])('%s按日历日期计算并格式化', (_name, occurredOn, boardingTime, alightingTime, alightingDate, minutes, formatted) => {
    const details = { boardingTime, alightingTime, alightingDate };
    expect(calculateRideDuration(occurredOn, details)).toBe(minutes);
    expect(formatRideDuration(occurredOn, details)).toBe(formatted);
  });

  test.each([
    {},
    { boardingTime: '08:00' },
    { alightingTime: '09:00' },
    { boardingTime: '08:00', alightingTime: '07:59' },
    { boardingTime: '08:00', alightingTime: '08:00' },
    { boardingTime: '23:00', alightingTime: '01:00' },
    { boardingTime: '08:00', alightingTime: '09:00', alightingDate: '2026-10-29' },
    { boardingTime: '24:00', alightingTime: '09:00' },
    { boardingTime: '08:00', alightingTime: '09:60' },
    { boardingTime: '8:00', alightingTime: '09:00' },
    { boardingTime: '08:00:00', alightingTime: '09:00' },
    { boardingTime: ' 08:00', alightingTime: '09:00' },
    { boardingTime: '08:00', alightingTime: '09:00', alightingDate: '2026-02-29' },
    { boardingTime: '08:00', alightingTime: '09:00', alightingDate: '2026-04-31' },
    { boardingTime: '08:00', alightingTime: '09:00', alightingDate: '2026-13-01' },
  ])('缺失、非法或非正时长返回 null，输入 %j', details => {
    expect(calculateRideDuration('2026-10-30', details)).toBeNull();
    expect(formatRideDuration('2026-10-30', details)).toBeNull();
  });

  test.each(['', '2026-2-01', '2026-02-29', '2026-00-01', '2026-01-00', 'invalid'])('上车日期 %s 无效时返回 null', occurredOn => {
    const details = { boardingTime: '08:00', alightingTime: '09:00' };
    expect(calculateRideDuration(occurredOn, details)).toBeNull();
    expect(formatRideDuration(occurredOn, details)).toBeNull();
  });

  test('没有附加信息时返回 null', () => {
    expect(calculateRideDuration('2026-10-30')).toBeNull();
    expect(formatRideDuration('2026-10-30')).toBeNull();
  });
});
