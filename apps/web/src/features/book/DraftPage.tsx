import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import type { Alternative, Conflict, PolicyReason, PreviewItem } from '@wb/shared';
import { Alternatives, ConflictList, PolicyReasons } from '@/components/booking/status';
import { BudgetImpactView } from '@/components/budget/BudgetMeter';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Checkbox, Field, FormError, Select, Textarea } from '@/components/ui/form';
import { Badge, Card, Empty, PageHeader } from '@/components/ui/layout';
import { hasRole, useMeData } from '@/features/auth/useMe';
import { ApiError } from '@/lib/api';
import { formatMoney } from '@/lib/money';
import { addDays, cityOf, formatRange, localHint, zoned, zonedToUtc } from '@/lib/time';
import { draftBody, useDraft, type DraftEntry } from './draft';
import { useCreateBooking, usePreview } from './queries';

/** Per-item problems from a 409/422 at submit, keyed by item index. */
interface SubmitProblem {
  conflicts: Conflict[];
  alternatives: Alternative[];
  reasons: PolicyReason[];
}
function problemsFrom(err: unknown): Map<number, SubmitProblem> {
  const out = new Map<number, SubmitProblem>();
  if (!(err instanceof ApiError)) return out;
  const items = (
    err.details as
      | {
          items?: {
            index: number;
            conflicts?: Conflict[];
            alternatives?: Alternative[];
            reasons?: PolicyReason[];
          }[];
        }
      | undefined
  )?.items;
  for (const i of items ?? []) {
    out.set(i.index, {
      conflicts: i.conflicts ?? [],
      alternatives: i.alternatives ?? [],
      reasons: i.reasons ?? [],
    });
  }
  return out;
}

/** Date + start + end in the resource's zone; writes exact instants back to the draft. */
function TimeFields({
  entry,
  onChange,
}: {
  entry: DraftEntry;
  onChange: (startsAt: string, endsAt: string) => void;
}) {
  const tz = entry.resource.timezone;
  const s = zoned(new Date(entry.startsAt), tz);
  const e = zoned(new Date(entry.endsAt), tz);
  const emit = (date: string, start: string, end: string) => {
    if (!date || !start || !end) return;
    onChange(
      zonedToUtc(date, start, tz).toISOString(),
      zonedToUtc(end <= start ? addDays(date, 1) : date, end, tz).toISOString(),
    );
  };
  const id = entry.key;
  return (
    <div className="flex flex-wrap items-end gap-2 text-sm">
      <Field label="Date" htmlFor={`d-${id}`}>
        <Input
          id={`d-${id}`}
          type="date"
          className="w-40"
          value={s.date}
          onChange={(ev) => emit(ev.target.value, s.time, e.time)}
        />
      </Field>
      <Field label="Start" htmlFor={`s-${id}`}>
        <Input
          id={`s-${id}`}
          type="time"
          step={300}
          className="w-28"
          value={s.time}
          onChange={(ev) => emit(s.date, ev.target.value, e.time)}
        />
      </Field>
      <Field label="End" htmlFor={`e-${id}`}>
        <Input
          id={`e-${id}`}
          type="time"
          step={300}
          className="w-28"
          value={e.time}
          onChange={(ev) => emit(s.date, s.time, ev.target.value)}
        />
      </Field>
    </div>
  );
}

function Outcome({ p }: { p: PreviewItem | undefined }) {
  if (!p) return <Badge>Checking…</Badge>;
  if (!p.available) return <Badge tone="warn">Not available</Badge>;
  if (p.policy.outcome === 'denied') return <Badge tone="warn">Not allowed</Badge>;
  if (p.policy.outcome === 'needs_approval') return <Badge tone="warn">Needs approval</Badge>;
  return (
    <Badge tone="good">{p.wouldBump > 0 ? `Available (bumps ${p.wouldBump})` : 'Available'}</Badge>
  );
}

export function DraftPage() {
  const me = useMeData();
  const isOrgAdmin = hasRole(me.roles, 'org_admin');
  const { draft, update, remove, set, clear } = useDraft();
  const navigate = useNavigate();
  const body = useMemo(
    () => draftBody({ ...draft, override: isOrgAdmin && draft.override }),
    [draft, isOrgAdmin],
  );
  const bodyKey = JSON.stringify(body);
  const preview = usePreview(body, draft.items.length > 0);
  const create = useCreateBooking();
  // One key per exact draft: a retry after a network error replays instead of booking twice.
  const idempotencyKey = useMemo(() => crypto.randomUUID(), [bodyKey]);
  const [submitted, setSubmitted] = useState<string | null>(null);
  const problems =
    submitted === bodyKey ? problemsFrom(create.error) : new Map<number, SubmitProblem>();

  if (draft.items.length === 0) {
    return (
      <div className="mx-auto max-w-3xl space-y-4">
        <PageHeader title="Your booking" />
        <Empty>
          Nothing in your booking yet.{' '}
          <Link to="/book" className="underline">
            Find a room, car, equipment or catering
          </Link>{' '}
          and choose "Add to booking".
        </Empty>
      </div>
    );
  }

  // Other-resource alternatives are the same type at the same location, so mode and zone carry over.
  const pickAlternative = (e: DraftEntry, a: Alternative) =>
    update(e.key, {
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      resource: { ...e.resource, id: a.resourceId, name: a.resourceName },
    });

  const confirm = async () => {
    setSubmitted(bodyKey);
    try {
      const res = await create.mutateAsync({ body, key: idempotencyKey });
      clear();
      void navigate(`/bookings/${res.id}`, {
        state: {
          justBooked: true,
          bumped: res.bumpedItemIds.length,
          pending: res.items.filter((i) => i.status === 'pending_approval').length,
        },
      });
    } catch {
      /* shown below */
    }
  };

  const p = preview.data;
  const currency = p?.total.currency ?? me.organization.currency;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="Review your booking"
        actions={
          <Link to="/book" className="text-sm hover:underline">
            + Add something else
          </Link>
        }
      />
      <Card className="space-y-3">
        <Field label="Title" htmlFor="d-title">
          <Input
            id="d-title"
            value={draft.title}
            placeholder="e.g. Client meeting"
            maxLength={200}
            onChange={(e) => set({ title: e.target.value })}
          />
        </Field>
        {me.groups.length > 1 && (
          <Field
            label="Paid by"
            htmlFor="d-group"
            hint="Which of your groups' budgets pays for anything with a price"
          >
            <Select
              id="d-group"
              value={draft.budgetGroupId ?? ''}
              onChange={(e) => set({ budgetGroupId: e.target.value || undefined })}
            >
              <option value="">
                {me.primaryGroupId
                  ? `${me.groups.find((g) => g.id === me.primaryGroupId)?.name ?? 'Your group'} (your main group)`
                  : 'Choose a group'}
              </option>
              {me.groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Notes (optional)" htmlFor="d-notes">
          <Textarea
            id="d-notes"
            value={draft.notes}
            maxLength={2000}
            onChange={(e) => set({ notes: e.target.value })}
          />
        </Field>
      </Card>

      <ol className="space-y-3" aria-label="Items">
        {draft.items.map((e, index) => {
          const pi = p?.items[index];
          const sp = problems.get(index);
          const tz = e.resource.timezone;
          return (
            <li key={e.key}>
              <Card className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-medium">
                      {e.resource.name}{' '}
                      <span className="text-sm font-normal text-muted-foreground">
                        · {e.resource.typeName}
                      </span>
                    </p>
                    <p className="text-sm">
                      {formatRange(e.startsAt, e.endsAt, tz)} ({cityOf(tz)}){' '}
                      <span className="text-muted-foreground">
                        {localHint(e.startsAt, e.endsAt, tz)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <Outcome p={pi} />
                    <span className="text-sm tabular-nums">
                      {pi ? formatMoney(pi.price.amountMinor, pi.price.currency) : ''}
                    </span>
                  </div>
                </div>
                {e.resource.bookingMode !== 'exclusive' && (
                  <div className="flex items-center gap-2 text-sm">
                    <label htmlFor={`q-${e.key}`}>
                      {e.resource.bookingMode === 'order' ? 'People' : 'How many'}
                    </label>
                    <Input
                      id={`q-${e.key}`}
                      type="number"
                      min={1}
                      className="w-24"
                      value={e.quantity}
                      onChange={(ev) =>
                        update(e.key, {
                          quantity: Math.max(1, Math.floor(Number(ev.target.value) || 1)),
                        })
                      }
                    />
                  </div>
                )}
                {pi && <PolicyReasons reasons={pi.policy.reasons} />}
                {pi && <ConflictList conflicts={pi.conflicts} timezone={tz} />}
                {sp && <PolicyReasons reasons={sp.reasons} />}
                {sp && <ConflictList conflicts={sp.conflicts} timezone={tz} />}
                <Alternatives
                  alternatives={
                    sp?.alternatives.length ? sp.alternatives : (pi?.alternatives ?? [])
                  }
                  timezone={tz}
                  onPick={(a) => pickAlternative(e, a)}
                />
                <TimeFields
                  entry={e}
                  onChange={(startsAt, endsAt) => update(e.key, { startsAt, endsAt })}
                />
                <div className="flex gap-4 text-sm">
                  <Link to={`/book/${e.resource.id}`} className="hover:underline">
                    See availability
                  </Link>
                  <button
                    type="button"
                    className="text-destructive hover:underline"
                    onClick={() => remove(e.key)}
                  >
                    Remove
                  </button>
                </div>
              </Card>
            </li>
          );
        })}
      </ol>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <span className="font-medium">Total</span>
          <span className="font-medium tabular-nums">
            {p ? formatMoney(p.total.amountMinor, currency) : '…'}
          </span>
        </div>
        {p?.budget && <BudgetImpactView impact={p.budget} />}
        {isOrgAdmin && (
          <Checkbox
            checked={draft.override}
            onChange={(ev) => set({ override: ev.target.checked })}
            label="Override: cancel other people's bookings that overlap these rooms (they are notified)"
          />
        )}
        <FormError error={preview.error} />
        {create.error && submitted === bodyKey && (
          <FormError
            error={
              create.error instanceof ApiError &&
              (create.error.code === 'BOOKING_CONFLICT' || create.error.code === 'POLICY_DENIED')
                ? new Error(`${create.error.message}. Nothing was booked; see the items above.`)
                : create.error
            }
          />
        )}
        <p className="text-sm text-muted-foreground">
          All items are booked together or not at all.{' '}
          {p?.items.some((i) => i.policy.outcome === 'needs_approval') &&
            'Items that need approval hold their slot until an administrator decides (at most 48 hours). '}
          {p && !p.canSubmit && 'Fix the items marked above first.'}
        </p>
        <div className="flex gap-3">
          <Button
            onClick={() => void confirm()}
            disabled={create.isPending || !p || !p.canSubmit || preview.isFetching}
          >
            {create.isPending
              ? 'Booking…'
              : p?.items.some((i) => i.policy.outcome === 'needs_approval')
                ? 'Book and send for approval'
                : 'Confirm booking'}
          </Button>
          <Button variant="ghost" onClick={clear}>
            Discard
          </Button>
        </div>
      </Card>
    </div>
  );
}
