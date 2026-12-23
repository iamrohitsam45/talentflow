import type { JobDto } from '@talentflow/shared-types';

const locale = navigator.language || 'en-IN';
export const formatDate = (iso: string) =>
  new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(iso));
export const formatDateTime = (iso: string, timeZone?: string) =>
  new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(new Date(iso));
export const formatTime = (iso: string) =>
  new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(iso));

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];
export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000;
  const unit = UNITS.find(([, s]) => Math.abs(seconds) >= s);
  return unit
    ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(seconds / unit[1]), unit[0])
    : 'just now';
}
export const formatBytes = (n: number) =>
  n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
export const formatHours = (h: number | null) =>
  h === null ? 'No data' : h < 48 ? `${h} h` : `${Math.round((h / 24) * 10) / 10} days`;
export function formatPay(c: JobDto['compensation']): string | null {
  if (!c || (c.min === undefined && c.max === undefined)) return null;
  const f = new Intl.NumberFormat(c.currency === 'INR' ? 'en-IN' : locale, {
    style: 'currency',
    currency: c.currency,
    maximumFractionDigits: 0,
  });
  const range = [c.min, c.max]
    .filter((v) => v !== undefined)
    .map((v) => f.format(v))
    .join(' to ');
  return `${range} a ${c.period}`;
}
export const experienceRange = (j: Pick<JobDto, 'minExperience' | 'maxExperience'>) =>
  j.maxExperience ? `${j.minExperience} to ${j.maxExperience} years` : `${j.minExperience}+ years`;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** Browsers still report some zones by their old names, which would not match what is stored. */
const MODERN: Record<string, string> = {
  'Asia/Calcutta': 'Asia/Kolkata',
  'Asia/Saigon': 'Asia/Ho_Chi_Minh',
  'Asia/Katmandu': 'Asia/Kathmandu',
  'Asia/Rangoon': 'Asia/Yangon',
  'Europe/Kiev': 'Europe/Kyiv',
};
const modern = (z: string) => MODERN[z] ?? z;
export const localTimeZone = () => modern(Intl.DateTimeFormat().resolvedOptions().timeZone);
export const timeZones = (): string[] => [
  ...new Set([localTimeZone(), 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? []).map(modern)]),
];
