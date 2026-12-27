import { FARE_CURRENCIES, RIDE_DETAIL_KEYS } from '../../../../packages/application/records.mjs';
import type {
  FareCurrency,
  RecordMetadata,
  RideDetailKey,
  RideDetails,
  RideFare,
  VehicleDetails,
  VehicleRef,
} from '../../../../packages/application/records.mjs';

export interface CurrencyOption {
  readonly code: FareCurrency;
  readonly name: string;
  readonly label: string;
}

export const DEFAULT_FARE_CURRENCY: FareCurrency = 'CNY';

export const COMMON_FARE_CURRENCIES: readonly CurrencyOption[] = Object.freeze([
  { code: 'CNY', name: '人民币', label: '人民币 (CNY)' },
  { code: 'HKD', name: '港币', label: '港币 (HKD)' },
  { code: 'MOP', name: '澳门元', label: '澳门元 (MOP)' },
]);

export type RideTextKey = Exclude<RideDetailKey, 'fare'>;

export interface RideDetailFieldMeta {
  readonly key: RideTextKey;
  readonly label: string;
  readonly inputType: 'text' | 'time' | 'date';
  readonly placeholder?: string;
}

export interface RideDetailGroupMeta {
  readonly id: 'boarding' | 'operation' | 'seating';
  readonly title: string;
  readonly fields: readonly RideDetailFieldMeta[];
}

export type RideDetailsForm = Record<RideTextKey, string> & {
  fareAmount: string;
  fareCurrency: string;
};

export type RideDetailsErrorKey = 'alightingDate' | 'boardingTime' | 'alightingTime' | 'fareAmount' | 'fareCurrency';
export type RideDetailsFormErrors = Partial<Record<RideDetailsErrorKey, string>>;

export const BOARDING_FIELDS: readonly RideDetailFieldMeta[] = Object.freeze([
  Object.freeze({ key: 'boardingTime', label: '上车时间', inputType: 'time' }),
  Object.freeze({ key: 'boardingPlatform', label: '上车站台', inputType: 'text' }),
  Object.freeze({ key: 'alightingDate', label: '下车日期', inputType: 'date' }),
  Object.freeze({ key: 'alightingTime', label: '下车时间', inputType: 'time' }),
  Object.freeze({ key: 'alightingPlatform', label: '下车站台', inputType: 'text' }),
]);

export const OPERATION_FIELDS: readonly RideDetailFieldMeta[] = Object.freeze([
  Object.freeze({ key: 'trainNumber', label: '车次号', inputType: 'text' }),
  Object.freeze({ key: 'serviceClass', label: '种别（等级）', inputType: 'text' }),
  Object.freeze({ key: 'trainName', label: '列车名（昵称）', inputType: 'text' }),
  Object.freeze({ key: 'destination', label: '终点站', inputType: 'text' }),
  Object.freeze({ key: 'operator', label: '运营商', inputType: 'text' }),
  Object.freeze({ key: 'operationNumber', label: '运行编号', inputType: 'text' }),
]);

export const SEATING_TEXT_FIELDS: readonly RideDetailFieldMeta[] = Object.freeze([
  Object.freeze({ key: 'seatClass', label: '席位类型', inputType: 'text' }),
  Object.freeze({ key: 'carNumber', label: '车厢号', inputType: 'text' }),
  Object.freeze({ key: 'seatNumber', label: '座位号', inputType: 'text' }),
]);

export const RIDE_DETAIL_GROUPS: readonly RideDetailGroupMeta[] = Object.freeze([
  Object.freeze({ id: 'boarding', title: '乘降信息', fields: BOARDING_FIELDS }),
  Object.freeze({ id: 'operation', title: '运行信息', fields: OPERATION_FIELDS }),
  Object.freeze({ id: 'seating', title: '乘车席位', fields: SEATING_TEXT_FIELDS }),
]);

const TEXT_KEYS: readonly RideTextKey[] = Object.freeze(
  RIDE_DETAIL_GROUPS.flatMap((group) => group.fields.map((field) => field.key)),
);

const CLOCK_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function isFareCurrency(value: string): value is FareCurrency {
  return (FARE_CURRENCIES as readonly string[]).includes(value);
}

function isValidCalendarDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function normalizeFareAmount(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const match = /^(\d*)(?:\.(\d{1,2}))?$/.exec(trimmed);
  if (!match || (match[1].length === 0 && match[2] === undefined)) return null;
  const intPart = (match[1] || '0').replace(/^0+(?=\d)/, '');
  if (intPart.length > 10) return null;
  const normalized = match[2] !== undefined ? `${intPart}.${match[2]}` : intPart;
  return /^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/.test(normalized) ? normalized : null;
}

export function emptyRideDetailsForm(occurredOn = ''): RideDetailsForm {
  const base = Object.fromEntries(TEXT_KEYS.map((key) => [key, ''])) as Record<RideTextKey, string>;
  return {
    ...base,
    alightingDate: occurredOn,
    fareAmount: '',
    fareCurrency: DEFAULT_FARE_CURRENCY,
  };
}

export function rideDetailsToForm(details?: RideDetails, occurredOn = ''): RideDetailsForm {
  const form = emptyRideDetailsForm(occurredOn);
  if (!details) return form;
  for (const key of TEXT_KEYS) {
    const value = details[key];
    if (typeof value === 'string' && (key !== 'alightingDate' || value.length > 0)) {
      form[key] = value;
    }
  }
  if (details.fare) {
    form.fareAmount = details.fare.amount;
    form.fareCurrency = details.fare.currency;
  }
  return form;
}

export function validateRideDetailsForm(
  form: RideDetailsForm,
  occurredOn = '',
  options?: { readonly fareBadInput?: boolean },
): { readonly errors: RideDetailsFormErrors; readonly message: string } {
  const errors: Record<string, string> = {};
  const alightingDate = form.alightingDate.trim();
  if (alightingDate.length > 0) {
    if (!isValidCalendarDay(alightingDate)) {
      errors.alightingDate = '下车日期格式无效，请选择真实日期。';
    } else if (occurredOn && alightingDate < occurredOn) {
      errors.alightingDate = '下车日期不能早于乘车日期。';
    }
  }
  const boardingTime = form.boardingTime.trim();
  if (boardingTime.length > 0 && !CLOCK_TIME.test(boardingTime)) {
    errors.boardingTime = '上车时间需为 24 小时制（如 08:35）。';
  }
  const alightingTime = form.alightingTime.trim();
  if (alightingTime.length > 0 && !CLOCK_TIME.test(alightingTime)) {
    errors.alightingTime = '下车时间需为 24 小时制（如 09:12）。';
  }
  if (options?.fareBadInput) {
    errors.fareAmount = '实付票价仅允许填写非负数字（最多两位小数）。';
  } else {
    const normalizedFare = normalizeFareAmount(form.fareAmount);
    if (normalizedFare === null) {
      errors.fareAmount = '实付票价仅允许填写非负数字（最多两位小数）。';
    } else if (normalizedFare.length > 0) {
      const currency = form.fareCurrency.trim().toUpperCase();
      if (!isFareCurrency(currency)) {
        errors.fareCurrency = '票价币种仅支持人民币（CNY）、港币（HKD）或澳门元（MOP）。';
      }
    }
  }
  const typedErrors = errors as RideDetailsFormErrors;
  return { errors: typedErrors, message: Object.values(errors).join(' ') };
}

export function compactRideDetails(form: RideDetailsForm, occurredOn = ''): RideDetails {
  const result: { [K in RideDetailKey]?: K extends 'fare' ? RideFare : string } = {};
  const boardingTime = form.boardingTime.trim();
  const boardingPlatform = form.boardingPlatform.trim();
  const alightingDate = form.alightingDate.trim();
  const alightingTime = form.alightingTime.trim();
  const alightingPlatform = form.alightingPlatform.trim();

  if (boardingTime.length > 0) result.boardingTime = boardingTime;
  if (boardingPlatform.length > 0) result.boardingPlatform = boardingPlatform;
  // Q2=A：下车日期默认显示乘车日期，仅当改为不同日期或填了下车时间/站台时才一并落盘。
  if (alightingDate.length > 0 && (alightingDate !== occurredOn || alightingTime.length > 0 || alightingPlatform.length > 0)) {
    result.alightingDate = alightingDate;
  }
  if (alightingTime.length > 0) result.alightingTime = alightingTime;
  if (alightingPlatform.length > 0) result.alightingPlatform = alightingPlatform;

  for (const key of TEXT_KEYS) {
    if (key === 'boardingTime' || key === 'boardingPlatform' || key === 'alightingDate' || key === 'alightingTime' || key === 'alightingPlatform') {
      continue;
    }
    const trimmed = form[key].trim();
    if (trimmed.length > 0) result[key] = trimmed;
  }

  const normalizedFare = normalizeFareAmount(form.fareAmount);
  if (normalizedFare !== null && normalizedFare.length > 0) {
    const rawCurrency = form.fareCurrency.trim().toUpperCase();
    const currency: FareCurrency = isFareCurrency(rawCurrency) ? rawCurrency : DEFAULT_FARE_CURRENCY;
    result.fare = { amount: normalizedFare, currency };
  }
  return result;
}

export function formatRideFare(fare: RideFare): string {
  const known = COMMON_FARE_CURRENCIES.find((item) => item.code === fare.currency);
  return known ? `${known.name} ${fare.amount}（${fare.currency}）` : `${fare.amount} ${fare.currency}`;
}

export interface FilledRideDetailEntry {
  readonly key: RideDetailKey;
  readonly label: string;
  readonly value: string;
}

export interface FilledRideDetailGroup {
  readonly id: RideDetailGroupMeta['id'];
  readonly title: string;
  readonly entries: readonly FilledRideDetailEntry[];
}

export function filledRideDetailGroups(details?: RideDetails): readonly FilledRideDetailGroup[] {
  if (!details) return [];
  const groups: FilledRideDetailGroup[] = [];
  for (const group of RIDE_DETAIL_GROUPS) {
    const entries: FilledRideDetailEntry[] = [];
    for (const field of group.fields) {
      const raw = details[field.key];
      const value = typeof raw === 'string' ? raw.trim() : '';
      if (value.length > 0) entries.push({ key: field.key, label: field.label, value });
    }
    if (group.id === 'seating' && details.fare) {
      entries.push({ key: 'fare', label: '实付票价', value: formatRideFare(details.fare) });
    }
    if (entries.length > 0) groups.push({ id: group.id, title: group.title, entries });
  }
  return groups;
}

export function filledRideDetailEntries(details?: RideDetails): readonly FilledRideDetailEntry[] {
  return filledRideDetailGroups(details).flatMap((group) => group.entries);
}

export function sameRideDetails(a?: RideDetails, b?: RideDetails): boolean {
  return RIDE_DETAIL_KEYS.every((key) => {
    if (key === 'fare') {
      return (a?.fare?.amount ?? '') === (b?.fare?.amount ?? '')
        && (a?.fare?.currency ?? '') === (b?.fare?.currency ?? '');
    }
    return (a?.[key]?.trim() ?? '') === (b?.[key]?.trim() ?? '');
  });
}

export function sameRideDetailsForm(a: RideDetailsForm, b: RideDetailsForm): boolean {
  return TEXT_KEYS.every((key) => a[key].trim() === b[key].trim())
    && a.fareAmount.trim() === b.fareAmount.trim()
    && a.fareCurrency.trim().toUpperCase() === b.fareCurrency.trim().toUpperCase();
}

export function trimVehicleDetails(details: VehicleDetails): VehicleDetails {
  return {
    model: details.model.trim(),
    number: details.number.trim(),
    formation: details.formation.trim(),
  };
}

export function hasVehicleDetails(details?: VehicleDetails): boolean {
  return Boolean(details && (details.model.trim() || details.number.trim() || details.formation.trim()));
}

export function buildSupplementPatch(
  details: VehicleDetails,
  rideDetails?: RideDetails,
  options?: { readonly hadVehicle?: boolean; readonly vehicleRef?: VehicleRef },
): RecordMetadata {
  const includeRide = rideDetails !== undefined;
  const includeVehicle = hasVehicleDetails(details) || Boolean(options?.hadVehicle) || !includeRide;
  return {
    ...(includeVehicle ? { vehicleDetails: details } : {}),
    ...(includeRide ? { rideDetails } : {}),
    ...(options?.vehicleRef ? { vehicleRef: { ...options.vehicleRef } } : {}),
  };
}
