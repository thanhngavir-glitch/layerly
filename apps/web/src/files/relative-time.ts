const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400],
  ['month', 30 * 86_400],
  ['day', 86_400],
  ['hour', 3600],
  ['minute', 60],
];
const format = new Intl.RelativeTimeFormat('en', { numeric: 'always' });

const DAY = 86_400;
const HOUR = 3600;

/** How long something is still there, for example `Deleted in 2 days`. */
export function deletedIn(iso: string, now = Date.now()): string {
  const seconds = (new Date(iso).getTime() - now) / 1000;
  if (seconds < HOUR) return 'Deleted within the hour';
  const [length, unit] = seconds >= DAY ? ([DAY, 'day'] as const) : ([HOUR, 'hour'] as const);
  return `Deleted ${format.format(Math.round(seconds / length), unit)}`;
}

export function timeAgo(iso: string, now = Date.now()): string {
  const seconds = (now - new Date(iso).getTime()) / 1000;
  const unit = UNITS.find(([, length]) => seconds >= length);
  return unit ? format.format(-Math.floor(seconds / unit[1]), unit[0]) : 'just now';
}
