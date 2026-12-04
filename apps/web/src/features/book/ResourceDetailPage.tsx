import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError } from '@/components/ui/form';
import { Badge, Card, Empty } from '@/components/ui/layout';
import { MODE_HELP } from '@/features/admin/ResourcesPage';
import { ApiError } from '@/lib/api';
import {
  addDays,
  cityOf,
  formatRange,
  localHint,
  minutesToClock,
  zoned,
  zonedToUtc,
} from '@/lib/time';
import { AvailabilityGrid } from './AvailabilityGrid';
import { useDraft } from './draft';
import { useAvailability, useCatalogResource, useCatalogTypes } from './queries';
import { attributeChips, priceText } from './ResourceCard';

/** Monday of the week containing `date` (YYYY-MM-DD). */
function mondayOf(date: string) {
  const dow = (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(date, -dow);
}

export function ResourceDetailPage() {
  const { id = '' } = useParams();
  const resource = useCatalogResource(id);
  const types = useCatalogTypes();
  const tz = resource.data?.timezone ?? 'UTC';
  const now = useMemo(() => new Date(), []);
  const today = zoned(now, tz).date;
  const [week, setWeek] = useState<string | null>(null);
  const weekStart = week ?? mondayOf(today);
  const from = zonedToUtc(weekStart, '00:00', tz).toISOString();
  const to = zonedToUtc(addDays(weekStart, 7), '00:00', tz).toISOString();
  const isOrder = resource.data?.type.bookingMode === 'order';
  const availability = useAvailability(id, from, to, Boolean(resource.data) && !isOrder);

  const [date, setDate] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [added, setAdded] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const { add, draft, full } = useDraft();

  if (resource.error instanceof ApiError && resource.error.status === 404) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Empty>This resource doesn't exist or you can't book it.</Empty>
        <Link to="/book" className="text-sm hover:underline">
          ← Back to Book
        </Link>
      </div>
    );
  }
  if (resource.error) return <FormError error={resource.error} />;
  if (!resource.data) return <p className="text-muted-foreground">Loading…</p>;

  const r = resource.data;
  const schema = types.data?.items.find((t) => t.id === r.type.id)?.attributeSchema;
  const pooled = r.type.bookingMode === 'pooled';
  const wanted = pooled ? Math.max(1, Number(quantity) || 1) : 1;
  const selection =
    date && start && end
      ? {
          startsAt: zonedToUtc(date, start, tz).toISOString(),
          endsAt: zonedToUtc(end <= start ? addDays(date, 1) : date, end, tz).toISOString(),
        }
      : null;

  const pick = (s: Date) => {
    const z = zoned(s, tz);
    setDate(z.date);
    setStart(z.time);
    setEnd(minutesToClock(Math.min(z.minutes + 60, 23 * 60 + 59)));
    setAdded(null);
  };

  const addToDraft = () => {
    setFormError(null);
    if (!selection) return setFormError('Choose a date, start and end time.');
    if (Date.parse(selection.endsAt) <= Date.parse(selection.startsAt))
      return setFormError('End must be after start.');
    const q = r.type.bookingMode === 'exclusive' ? 1 : Number(quantity);
    if (!Number.isInteger(q) || q < 1)
      return setFormError('Quantity must be a whole number of at least 1.');
    const ok = add({
      resource: {
        id: r.id,
        name: r.name,
        typeName: r.type.name,
        bookingMode: r.type.bookingMode,
        timezone: tz,
        quantity: r.quantity,
        priceModel: r.priceModel,
      },
      startsAt: selection.startsAt,
      endsAt: selection.endsAt,
      quantity: q,
    });
    if (!ok) return setFormError('A booking can have at most 10 items.');
    setAdded(formatRange(selection.startsAt, selection.endsAt, tz));
  };

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex items-center justify-between">
        <Link to="/book" className="text-sm hover:underline">
          ← Back to Book
        </Link>
        {draft.items.length > 0 && (
          <Link to="/book/draft" className="text-sm font-medium hover:underline">
            Your booking draft ({draft.items.length}) →
          </Link>
        )}
      </div>
      <div className="flex items-center gap-3">
        <h1 className="text-xl font-semibold">{r.name}</h1>
        <Badge>{r.type.name}</Badge>
      </div>
      {r.description && <p>{r.description}</p>}
      <Card>
        <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Location</dt>
          <dd>{r.location?.name ?? '—'}</dd>
          <dt className="text-muted-foreground">Times shown in</dt>
          <dd>{r.timezone}</dd>
          {r.capacity && (
            <>
              <dt className="text-muted-foreground">Capacity</dt>
              <dd>{r.capacity} people</dd>
            </>
          )}
          {pooled && (
            <>
              <dt className="text-muted-foreground">Units</dt>
              <dd>{r.quantity}</dd>
            </>
          )}
          <dt className="text-muted-foreground">How it's booked</dt>
          <dd>{MODE_HELP[r.type.bookingMode]}</dd>
          <dt className="text-muted-foreground">Price</dt>
          <dd>{priceText(r)}</dd>
          <dt className="text-muted-foreground">Details</dt>
          <dd className="flex flex-wrap gap-1">
            {attributeChips(r, schema).map((c) => (
              <Badge key={c}>{c}</Badge>
            ))}
          </dd>
        </dl>
      </Card>

      <section aria-labelledby="when-h" className="space-y-3">
        <h2 id="when-h" className="font-medium">
          When
        </h2>
        {!isOrder && (
          <>
            <div className="flex items-center gap-2 text-sm">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setWeek(addDays(weekStart, -7))}
                disabled={weekStart <= mondayOf(today)}
              >
                ← Previous week
              </Button>
              <Button variant="outline" size="sm" onClick={() => setWeek(addDays(weekStart, 7))}>
                Next week →
              </Button>
              <span className="text-muted-foreground">
                Week of {weekStart} · {cityOf(tz)} time · pick a free slot, then adjust the times
              </span>
            </div>
            <FormError error={availability.error} />
            {availability.data && (
              <AvailabilityGrid
                availability={availability.data}
                weekStart={weekStart}
                now={now}
                wanted={wanted}
                selection={selection}
                onPick={pick}
              />
            )}
          </>
        )}
        <Card className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Date" htmlFor="b-date">
              <Input
                id="b-date"
                type="date"
                min={today}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </Field>
            <Field label={isOrder ? 'Deliver at' : 'Start'} htmlFor="b-start">
              <Input
                id="b-start"
                type="time"
                step={300}
                value={start}
                onChange={(e) => setStart(e.target.value)}
              />
            </Field>
            <Field label={isOrder ? 'Until' : 'End'} htmlFor="b-end">
              <Input
                id="b-end"
                type="time"
                step={300}
                value={end}
                onChange={(e) => setEnd(e.target.value)}
              />
            </Field>
            {r.type.bookingMode !== 'exclusive' && (
              <Field label={isOrder ? 'People' : 'How many'} htmlFor="b-qty">
                <Input
                  id="b-qty"
                  type="number"
                  min={1}
                  max={pooled ? r.quantity : undefined}
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                />
              </Field>
            )}
          </div>
          {selection && Date.parse(selection.endsAt) > Date.parse(selection.startsAt) && (
            <p className="text-sm text-muted-foreground">
              {formatRange(selection.startsAt, selection.endsAt, tz)} ({cityOf(tz)}){' '}
              {localHint(selection.startsAt, selection.endsAt, tz)}
            </p>
          )}
          <FormError error={formError ? new Error(formError) : null} />
          {added && (
            <p role="status" className="text-sm text-green-800">
              Added {r.name}, {added}.{' '}
              <Link to="/book/draft" className="font-medium underline">
                Review and confirm
              </Link>{' '}
              or keep adding (e.g. catering or equipment).
            </p>
          )}
          <Button onClick={addToDraft} disabled={full}>
            Add to booking
          </Button>
        </Card>
      </section>
    </div>
  );
}
