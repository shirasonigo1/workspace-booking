import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router';
import type { BookingItem } from '@wb/shared';
import { PolicyReasons, StatusBadge } from '@/components/booking/status';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError } from '@/components/ui/form';
import { Card, ConfirmButton, Empty, PageHeader } from '@/components/ui/layout';
import { ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import {
  addDays,
  cityOf,
  formatMoment,
  formatRange,
  localHint,
  zoned,
  zonedToUtc,
} from '@/lib/time';
import { useBooking, useCancelItem, useCancelRequest, useModifyItem } from './queries';

const live = (i: BookingItem) => i.status === 'confirmed' || i.status === 'pending_approval';

function ChangeForm({ item, onDone }: { item: BookingItem; onDone: () => void }) {
  const tz = item.timezone;
  const s = zoned(new Date(item.startsAt), tz);
  const e = zoned(new Date(item.endsAt), tz);
  const [date, setDate] = useState(s.date);
  const [start, setStart] = useState(s.time);
  const [end, setEnd] = useState(e.time);
  const [quantity, setQuantity] = useState(String(item.quantity));
  const modify = useModifyItem();
  const startsAt = zonedToUtc(date, start, tz).toISOString();
  const endsAt = zonedToUtc(end <= start ? addDays(date, 1) : date, end, tz).toISOString();

  const save = () =>
    modify.mutate(
      {
        id: item.id,
        body: {
          ifVersion: item.version,
          startsAt,
          endsAt,
          ...(item.resource.bookingMode !== 'exclusive' ? { quantity: Number(quantity) } : {}),
        },
      },
      { onSuccess: onDone },
    );
  const stale = modify.error instanceof ApiError && modify.error.code === 'VERSION_CONFLICT';
  return (
    <div className="space-y-3 rounded-md border bg-muted/40 p-3">
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Date" htmlFor={`m-d-${item.id}`}>
          <Input
            id={`m-d-${item.id}`}
            type="date"
            value={date}
            onChange={(ev) => setDate(ev.target.value)}
          />
        </Field>
        <Field label="Start" htmlFor={`m-s-${item.id}`}>
          <Input
            id={`m-s-${item.id}`}
            type="time"
            step={300}
            value={start}
            onChange={(ev) => setStart(ev.target.value)}
          />
        </Field>
        <Field label="End" htmlFor={`m-e-${item.id}`}>
          <Input
            id={`m-e-${item.id}`}
            type="time"
            step={300}
            value={end}
            onChange={(ev) => setEnd(ev.target.value)}
          />
        </Field>
        {item.resource.bookingMode !== 'exclusive' && (
          <Field label="How many" htmlFor={`m-q-${item.id}`}>
            <Input
              id={`m-q-${item.id}`}
              type="number"
              min={1}
              value={quantity}
              onChange={(ev) => setQuantity(ev.target.value)}
            />
          </Field>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        New time: {formatRange(startsAt, endsAt, tz)} ({cityOf(tz)}){' '}
        {localHint(startsAt, endsAt, tz)}
      </p>
      <FormError
        error={
          stale
            ? new Error(
                'This booking changed since you opened it. The page has been refreshed; try again.',
              )
            : modify.error
        }
      />
      <div className="flex gap-2">
        <Button size="sm" onClick={save} disabled={modify.isPending}>
          {modify.isPending ? 'Saving…' : 'Save change'}
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Close
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        If the new time isn't free, your current booking stays as it is.
      </p>
    </div>
  );
}

/** What the approval needed and, once decided, who decided and why (UX_DESIGN §4.3). */
function ApprovalInfo({ item: i }: { item: BookingItem }) {
  const a = i.approval;
  if (!a) return null;
  if (a.status === 'pending') {
    return (
      <div className="space-y-1">
        <PolicyReasons reasons={a.reasons} />
        {i.holdExpiresAt && (
          <p className="text-xs text-muted-foreground">
            Held for you until {formatMoment(i.holdExpiresAt, i.timezone)}. If nobody decides by
            then, the request expires and the slot is released.
          </p>
        )}
      </div>
    );
  }
  const verb = {
    approved: 'Approved',
    rejected: 'Not approved',
    expired: 'Expired',
    cancelled: 'Withdrawn',
  }[a.status];
  return (
    <p className="text-sm text-muted-foreground">
      {verb}
      {a.decidedBy && ` by ${a.decidedBy.displayName}`}
      {a.comment && `: “${a.comment}”`}
    </p>
  );
}

export function BookingDetailPage() {
  const { id = '' } = useParams();
  const location = useLocation();
  const state = location.state as {
    justBooked?: boolean;
    bumped?: number;
    pending?: number;
  } | null;
  const booking = useBooking(id);
  const cancelItem = useCancelItem();
  const cancelAll = useCancelRequest();
  const [editing, setEditing] = useState<string | null>(null);

  if (booking.error instanceof ApiError && booking.error.status === 404) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <Empty>This booking doesn't exist or isn't yours.</Empty>
        <Link to="/bookings" className="text-sm hover:underline">
          ← My bookings
        </Link>
      </div>
    );
  }
  if (booking.error) return <FormError error={booking.error} />;
  if (!booking.data) return <p className="text-muted-foreground">Loading…</p>;
  const r = booking.data;
  const now = Date.now();
  const anyLive = r.items.some((i) => live(i) && Date.parse(i.endsAt) > now);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link to="/bookings" className="text-sm hover:underline">
        ← My bookings
      </Link>
      {state?.justBooked && (
        <p
          role="status"
          className="rounded-md border border-green-600/30 bg-green-50 p-3 text-sm text-green-800"
        >
          {state.pending
            ? `Sent. ${state.pending === 1 ? 'One item waits' : `${state.pending} items wait`} for an administrator's approval; you'll get a notification when it's decided.`
            : 'Booked.'}{' '}
          {state.bumped
            ? `${state.bumped} overlapping booking(s) were cancelled and their owners notified.`
            : ''}
        </p>
      )}
      <PageHeader
        title={r.title}
        actions={
          <span className="tabular-nums">{formatMoney(r.total.amountMinor, r.total.currency)}</span>
        }
      />
      {r.fundingGroup && (
        <p className="text-sm text-muted-foreground">Paid from the {r.fundingGroup.name} budget</p>
      )}
      {r.notes && <p className="whitespace-pre-wrap text-sm">{r.notes}</p>}
      <ul className="space-y-3">
        {r.items.map((i) => {
          const change = r.items.find(
            (c) => c.replacesItemId === i.id && c.status === 'pending_approval',
          );
          const changeable = i.status === 'confirmed' && Date.parse(i.startsAt) > now && !change;
          const cancellable = live(i) && Date.parse(i.endsAt) > now;
          return (
            <li key={i.id}>
              <Card className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {i.resource.name}{' '}
                      <span className="text-sm font-normal text-muted-foreground">
                        · {i.resource.typeName}
                        {i.resource.locationName && ` · ${i.resource.locationName}`}
                      </span>
                    </p>
                    <p className="text-sm">
                      {formatRange(i.startsAt, i.endsAt, i.timezone)} ({cityOf(i.timezone)}){' '}
                      <span className="text-muted-foreground">
                        {localHint(i.startsAt, i.endsAt, i.timezone)}
                      </span>
                      {i.resource.bookingMode !== 'exclusive' && ` · ${i.quantity}`}
                    </p>
                    {i.replacesItemId && (
                      <p className="text-sm text-muted-foreground">
                        {i.status === 'pending_approval'
                          ? 'Requested change: your current booking stays until it is approved'
                          : 'A requested change'}
                      </p>
                    )}
                    {change && (
                      <p className="text-sm text-amber-800">A change is waiting for approval.</p>
                    )}
                    {i.cancelReason && (
                      <p className="text-sm text-muted-foreground">Reason: {i.cancelReason}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <StatusBadge status={i.status} />
                    <span className="text-sm tabular-nums">
                      {formatMoney(i.price.amountMinor, i.price.currency)}
                    </span>
                  </div>
                </div>
                <ApprovalInfo item={i} />
                {editing === i.id ? (
                  <ChangeForm item={i} onDone={() => setEditing(null)} />
                ) : (
                  <div className="flex gap-4 text-sm">
                    {changeable && (
                      <button
                        type="button"
                        className="hover:underline"
                        onClick={() => setEditing(i.id)}
                      >
                        Change
                      </button>
                    )}
                    {cancellable && (
                      <ConfirmButton
                        label={i.replacesItemId ? 'Withdraw this change' : 'Cancel this item'}
                        confirmLabel={i.replacesItemId ? 'Yes, withdraw it' : 'Yes, cancel it'}
                        disabled={cancelItem.isPending}
                        onConfirm={() => cancelItem.mutate({ id: i.id })}
                      />
                    )}
                  </div>
                )}
              </Card>
            </li>
          );
        })}
      </ul>
      <FormError error={cancelItem.error ?? cancelAll.error} />
      {anyLive && r.items.length > 1 && (
        <ConfirmButton
          label="Cancel the whole booking"
          confirmLabel="Yes, cancel everything"
          disabled={cancelAll.isPending}
          onConfirm={() => cancelAll.mutate({ id: r.id })}
        />
      )}
    </div>
  );
}
