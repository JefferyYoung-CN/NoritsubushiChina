import type { RideDetails } from '../../../../packages/application/records.mjs';

function calendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split('-').map(Number);
  // 先用固定基准年，再设置完整年份，避免 Date.UTC 将 00–99 年映射到 1900 年代。
  const date = new Date(Date.UTC(2000, 0, 1));
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? date.getTime() / 60_000 : null;
}

function clockMinutes(value: string | undefined): number | null {
  if (!value || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
}

export function calculateRideDuration(occurredOn: string, rideDetails?: RideDetails): number | null {
  const boarding = clockMinutes(rideDetails?.boardingTime);
  const alighting = clockMinutes(rideDetails?.alightingTime);
  const boardingDay = calendarDay(occurredOn);
  const alightingDay = calendarDay(rideDetails?.alightingDate || occurredOn);
  if (boarding === null || alighting === null || boardingDay === null || alightingDay === null) return null;
  const minutes = alightingDay + alighting - boardingDay - boarding;
  return minutes > 0 ? minutes : null;
}

export function formatRideDuration(occurredOn: string, rideDetails?: RideDetails): string | null {
  const minutes = calculateRideDuration(occurredOn, rideDetails);
  if (minutes === null) return null;
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder === 0 ? `${hours} 小时` : `${hours} 小时 ${remainder} 分钟`;
}
