import type { Availability } from '@wb/shared';
import { cn } from '@/lib/utils';
import { addDays, clockToMinutes, minutesToClock, zoned, zonedToUtc } from '@/lib/time';

const SLOT = 30;

interface Cell {
  start: Date;
  end: Date;
  state: 'past' | 'closed' | 'busy' | 'mine' | 'external' | 'free';
  free: number;
}

function hoursRange(a: Availability): [number, number] {
  const days = Object.values(a.openingHours ?? {});
  if (days.length === 0) return [7 * 60, 21 * 60];
  return [
    Math.min(...days.map((d) => clockToMinutes(d.open))),
    Math.max(...days.map((d) => clockToMinutes(d.close))),
  ];
}

/** Units in use at any moment inside [start, end) – same rule as the server. */
function peak(a: Availability, start: Date, end: Date): number {
  const ev: [number, number][] = [];
  for (const b of a.busy) {
    const s = Math.max(Date.parse(b.startsAt), start.getTime());
    const e = Math.min(Date.parse(b.endsAt), end.getTime());
    if (s < e) ev.push([s, b.quantity], [e, -b.quantity]);
  }
  ev.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  let cur = 0;
  let max = 0;
  for (const [, d] of ev) max = Math.max(max, (cur += d));
  return max;
}

function cellFor(a: Availability, date: string, minutes: number, now: Date, wanted: number): Cell {
  const start = zonedToUtc(date, minutesToClock(minutes), a.timezone);
  const end = new Date(start.getTime() + SLOT * 60_000);
  const overl = a.busy.filter(
    (b) => Date.parse(b.startsAt) < end.getTime() && Date.parse(b.endsAt) > start.getTime(),
  );
  const day = a.openingHours?.[zoned(start, a.timezone).weekday];
  const closed =
    a.openingHours !== null &&
    (!day || minutes < clockToMinutes(day.open) || minutes + SLOT > clockToMinutes(day.close));
  const free =
    a.bookingMode === 'pooled'
      ? Math.max(0, a.quantity - peak(a, start, end))
      : overl.length
        ? 0
        : 1;
  let state: Cell['state'] = 'free';
  if (end <= now) state = 'past';
  else if (closed) state = 'closed';
  else if (overl.some((b) => b.kind === 'external')) state = 'external';
  else if (a.bookingMode === 'exclusive' && overl.some((b) => b.mine)) state = 'mine';
  else if (free < wanted) state = 'busy';
  return { start, end, state, free };
}

const LABEL: Record<Cell['state'], string> = {
  past: 'past',
  closed: 'closed',
  busy: 'busy',
  mine: 'your booking',
  external: 'busy (calendar)',
  free: 'free',
};

/**
 * A week (or `days` days) of 30-minute slots in the resource's time zone (UX_DESIGN §3). Free cells are buttons;
 * other people's bookings show as "busy" without names (D21).
 */
export function AvailabilityGrid({
  availability: a,
  weekStart,
  now,
  wanted,
  selection,
  onPick,
  days: dayCount = 7,
}: {
  availability: Availability;
  weekStart: string;
  now: Date;
  wanted: number;
  selection: { startsAt: string; endsAt: string } | null;
  onPick: (start: Date) => void;
  /** The assistant's grid covers one day only (T5.5); outside the fetched range would read free. */
  days?: number;
}) {
  const days = Array.from({ length: dayCount }, (_, i) => addDays(weekStart, i));
  const [from, to] = hoursRange(a);
  const rows = Array.from({ length: Math.max(0, (to - from) / SLOT) }, (_, i) => from + i * SLOT);
  const sel = selection ? [Date.parse(selection.startsAt), Date.parse(selection.endsAt)] : null;
  const dayLabel = new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });

  return (
    <div className="overflow-x-auto rounded-lg border">
      <table className="w-full table-fixed border-collapse text-xs" aria-label="Availability">
        <thead>
          <tr>
            <th className="w-14 border-b bg-muted p-1" scope="col">
              <span className="sr-only">Time</span>
            </th>
            {days.map((d) => (
              <th key={d} scope="col" className="border-b bg-muted p-1 font-medium">
                {dayLabel.format(new Date(`${d}T12:00:00Z`))}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <tr key={m}>
              <th scope="row" className="border-r p-1 text-right font-normal text-muted-foreground">
                {m % 60 === 0 ? minutesToClock(m) : ''}
              </th>
              {days.map((d) => {
                const c = cellFor(a, d, m, now, wanted);
                const selected =
                  sel !== null && c.start.getTime() < sel[1]! && c.end.getTime() > sel[0]!;
                const label = `${d} ${minutesToClock(m)}: ${LABEL[c.state]}${a.bookingMode === 'pooled' && c.state !== 'past' && c.state !== 'closed' ? `, ${c.free} free` : ''}`;
                const cls = cn(
                  'h-6 w-full border-b border-r',
                  c.state === 'free' && 'bg-background hover:bg-accent',
                  c.state === 'busy' &&
                    'bg-zinc-300 [background-image:repeating-linear-gradient(45deg,transparent,transparent_4px,rgba(0,0,0,.08)_4px,rgba(0,0,0,.08)_8px)]',
                  c.state === 'mine' && 'bg-blue-200',
                  c.state === 'external' && 'bg-amber-200',
                  (c.state === 'past' || c.state === 'closed') && 'bg-muted',
                  selected && 'outline outline-2 -outline-offset-2 outline-primary',
                );
                return (
                  <td key={d} className="p-0">
                    {c.state === 'free' ? (
                      <button
                        type="button"
                        className={cls}
                        aria-label={label}
                        title={label}
                        onClick={() => onPick(c.start)}
                      >
                        {a.bookingMode === 'pooled' && (
                          <span className="text-[10px] text-muted-foreground">{c.free}</span>
                        )}
                      </button>
                    ) : (
                      <div className={cls} title={label} aria-label={label} role="img" />
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="flex flex-wrap gap-3 p-2 text-xs text-muted-foreground">
        <span>
          <span className="inline-block size-3 border bg-background align-middle" /> free
        </span>
        <span>
          <span className="inline-block size-3 bg-zinc-300 align-middle" /> busy
        </span>
        <span>
          <span className="inline-block size-3 bg-blue-200 align-middle" /> yours
        </span>
        <span>
          <span className="inline-block size-3 bg-amber-200 align-middle" /> busy in calendar
        </span>
        <span>
          <span className="inline-block size-3 bg-muted align-middle" /> closed or past
        </span>
      </p>
    </div>
  );
}
