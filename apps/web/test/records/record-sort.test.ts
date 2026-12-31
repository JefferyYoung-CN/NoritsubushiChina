import { describe, expect, test } from 'vitest';
import { sortRecords } from '../../src/records/record-sort';

const records = [
  { id: 'early', occurredOn: '2025-01-01' },
  { id: 'untimed', occurredOn: '2025-01-02' },
  { id: 'morning', occurredOn: '2025-01-02', rideDetails: { boardingTime: '08:00' } },
  { id: 'evening-a', occurredOn: '2025-01-02', rideDetails: { boardingTime: '18:00' } },
  { id: 'evening-b', occurredOn: '2025-01-02', rideDetails: { boardingTime: '18:00' } },
  { id: 'untimed-later', occurredOn: '2025-01-02' },
];

describe('记录排序', () => {
  test('默认记录时间降序；显式乘车时间降序同日有时间优先，相同时间与缺时间按录入逆序兜底', () => {
    expect(sortRecords(records).map(row => row.id)).toEqual([
      'untimed-later', 'evening-b', 'evening-a', 'morning', 'untimed', 'early',
    ]);
    expect(sortRecords(records, 'rideTime').map(row => row.id)).toEqual([
      'evening-b', 'evening-a', 'morning', 'untimed-later', 'untimed', 'early',
    ]);
    expect(records.map(row => row.id)).toEqual(['early', 'untimed', 'morning', 'evening-a', 'evening-b', 'untimed-later']);
  });

  test('乘车时间升序仍将有时间的记录排在同日无时间记录前面', () => {
    expect(sortRecords(records, 'rideTime', 'asc').map(row => row.id)).toEqual([
      'early', 'morning', 'evening-a', 'evening-b', 'untimed', 'untimed-later',
    ]);
  });

  test('记录时间升序保留输入顺序，降序逆序，不受乘车日期或时间影响', () => {
    expect(sortRecords(records, 'recordedOrder', 'asc')).toEqual(records);
    expect(sortRecords(records, 'recordedOrder', 'desc')).toEqual([...records].reverse());
  });

  test('空列表与空上车时间正常排序', () => {
    expect(sortRecords([])).toEqual([]);
    const emptyTimes = [
      { id: 'empty', occurredOn: '2025-01-02', rideDetails: { boardingTime: '' } },
      { id: 'missing', occurredOn: '2025-01-02' },
    ];
    expect(sortRecords(emptyTimes).map(row => row.id)).toEqual(['missing', 'empty']);
    expect(sortRecords(emptyTimes, 'rideTime', 'asc').map(row => row.id)).toEqual(['empty', 'missing']);
  });
});
