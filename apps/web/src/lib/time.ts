/**
 * Time zone helpers for the booking UI. Bookings are shown and picked in the resource's zone
 * (UX_DESIGN §5); the API gets exact instants. Intl does the zone maths, so DST is handled.
 */

const partsCache = new Map<string, Intl.DateTimeFormat>();
function partsFormatter(tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    });
    partsCache.set(tz, f);
  }
  return f;
}

export interface ZonedParts {
  date: string; // YYYY-MM-DD
  time: string; // HH:MM
  weekday: 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
  minutes: number; // since local midnight
}

export function zoned(instant: Date, tz: string): ZonedParts {
  const p = Object.fromEntries(
    partsFormatter(tz)
      .formatToParts(instant)
      .map((x) => [x.type, x.value]),
  );
  return {
    date: `${p.year}-${p.month}-${p.day}`,
    time: `${p.hour}:${p.minute}`,
    weekday: p.weekday!.toLowerCase().slice(0, 3) as ZonedParts['weekday'],
    minutes: Number(p.hour) * 60 + Number(p.minute),
  };
}

/** Offset of `tz` from UTC at `instant`, in minutes (e.g. +60 for London in summer). */
function offsetMinutes(instant: Date, tz: string): number {
  const z = zoned(instant, tz);
  const [y, m, d] = z.date.split('-').map(Number);
  const asUtc = Date.UTC(y!, m! - 1, d!, Math.floor(z.minutes / 60), z.minutes % 60);
  return Math.round((asUtc - Math.floor(instant.getTime() / 60_000) * 60_000) / 60_000);
}

/**
 * The instant at which the wall clock in `tz` shows `date` `time`. In the spring-forward gap
 * (a time that doesn't exist) this lands just after the gap; in the autumn overlap it picks the
 * first occurrence.
 */
export function zonedToUtc(date: string, time: string, tz: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wall = Date.UTC(y!, mo! - 1, d!, h!, mi!);
  // A zone changes offset at most once around a given day, so the offsets a day either side cover both cases.
  const candidates = [
    ...new Set(
      [-1, 1].map((days) => wall - offsetMinutes(new Date(wall + days * 86_400_000), tz) * 60_000),
    ),
  ];
  const valid = candidates.filter((c) => {
    const z = zoned(new Date(c), tz);
    return z.date === date && z.time === time;
  });
  return new Date(valid.length > 0 ? Math.min(...valid) : Math.max(...candidates));
}

export function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

export const minutesToClock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const clockToMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const dayFmt = (tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });
const timeFmt = (tz: string) =>
  new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });

/** "Tue 5 Mar, 10:00–11:00" in the zone; spans days when needed. */
export function formatRange(startsAt: string | Date, endsAt: string | Date, tz: string): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  const sameDay = dayFmt(tz).format(s) === dayFmt(tz).format(new Date(e.getTime() - 1));
  return sameDay
    ? `${dayFmt(tz).format(s)}, ${timeFmt(tz).format(s)}–${timeFmt(tz).format(e)}`
    : `${dayFmt(tz).format(s)} ${timeFmt(tz).format(s)} – ${dayFmt(tz).format(e)} ${timeFmt(tz).format(e)}`;
}

/** One moment in a zone: "Tue 5 Mar, 10:00". */
export function formatMoment(at: string | Date, tz: string): string {
  const d = new Date(at);
  return `${dayFmt(tz).format(d)}, ${timeFmt(tz).format(d)}`;
}

/** "(12:00–13:00 your time)" when the viewer's zone shows different clock times, else "". */
export function localHint(
  startsAt: string | Date,
  endsAt: string | Date,
  tz: string,
  viewer = browserZone(),
): string {
  const s = new Date(startsAt);
  const e = new Date(endsAt);
  if (
    timeFmt(tz).format(s) === timeFmt(viewer).format(s) &&
    dayFmt(tz).format(s) === dayFmt(viewer).format(s)
  )
    return '';
  return `(${formatRange(s, e, viewer)} your time)`;
}

export const cityOf = (tz: string) => tz.split('/').pop()!.replace(/_/g, ' ');
