export type RecordSortBy = 'rideTime' | 'recordedOrder';
export type RecordSortDir = 'desc' | 'asc';

interface SortableRecord {
  readonly occurredOn: string;
  readonly rideDetails?: { readonly boardingTime?: string };
}

/** 输入顺序是本地追加顺序或云端 submit_seq 升序，排序不改动原列表。 */
export function sortRecords<T extends SortableRecord>(
  records: readonly T[], sortBy: RecordSortBy = 'recordedOrder', sortDir: RecordSortDir = 'desc',
): T[] {
  const direction = sortDir === 'asc' ? 1 : -1;
  return records.map((record, index) => ({ record, index })).sort((a, b) => {
    if (sortBy === 'rideTime') {
      const date = a.record.occurredOn.localeCompare(b.record.occurredOn);
      if (date) return date * direction;
      const aTime = a.record.rideDetails?.boardingTime;
      const bTime = b.record.rideDetails?.boardingTime;
      if (Boolean(aTime) !== Boolean(bTime)) return aTime ? -1 : 1;
      const time = (aTime ?? '').localeCompare(bTime ?? '');
      if (time) return time * direction;
    }
    return (a.index - b.index) * direction;
  }).map(({ record }) => record);
}
