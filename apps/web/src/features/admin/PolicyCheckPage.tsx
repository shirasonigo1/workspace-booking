import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Badge, Card, PageHeader } from '@/components/ui/layout';
import { ConflictList, PolicyReasons } from '@/components/booking/status';
import { useMeData } from '@/features/auth/useMe';
import { formatMoney } from '@/lib/money';
import { addDays, cityOf, zonedToUtc } from '@/lib/time';
import { useLocations, useResources, useSimulate, useUsers } from './queries';

const OUTCOME = {
  allowed: { label: 'Would be confirmed', tone: 'good' },
  needs_approval: { label: 'Would need approval', tone: 'warn' },
  denied: { label: 'Would be refused', tone: 'neutral' },
} as const;

/** T3.7: "why can't Dana book this?" The preview as that person would see it; nothing is booked. */
export function PolicyCheckPage() {
  const { organization } = useMeData();
  const users = useUsers();
  const resources = useResources();
  const locations = useLocations();
  const simulate = useSimulate();
  const [userId, setUserId] = useState('');
  const [resourceId, setResourceId] = useState('');
  const [date, setDate] = useState('');
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('11:00');
  const [quantity, setQuantity] = useState('1');

  const res = resources.data?.items.find((r) => r.id === resourceId);
  const tz =
    res?.timezone ??
    locations.data?.items.find((l) => l.id === res?.locationId)?.timezone ??
    organization.timezone;
  const ready = userId && res && date && start && end;
  const run = () => {
    if (!ready) return;
    const startsAt = zonedToUtc(date, start, tz).toISOString();
    const endsAt = zonedToUtc(end <= start ? addDays(date, 1) : date, end, tz).toISOString();
    simulate.mutate({
      userId,
      draft: {
        title: 'Policy check',
        items: [{ resourceId, startsAt, endsAt, quantity: Number(quantity) || 1 }],
      },
    });
  };
  const result = simulate.data;
  const item = result?.items[0];

  return (
    <div className="space-y-4">
      <PageHeader title="Policy check" />
      <p className="text-sm text-muted-foreground">
        See what would happen if someone booked this, with their access, their bookings and every
        rule. Nothing is booked.
      </p>
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Person" htmlFor="pc-user">
            <Select id="pc-user" value={userId} onChange={(e) => setUserId(e.target.value)}>
              <option value="">Choose…</option>
              {users.data?.items.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.displayName}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Resource" htmlFor="pc-res">
            <Select id="pc-res" value={resourceId} onChange={(e) => setResourceId(e.target.value)}>
              <option value="">Choose…</option>
              {resources.data?.items
                .filter((r) => r.status === 'active')
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
            </Select>
          </Field>
          <Field label="How many" htmlFor="pc-q">
            <Input
              id="pc-q"
              type="number"
              min={1}
              value={quantity}
              onChange={(e) => setQuantity(e.target.value)}
            />
          </Field>
          <Field label="Date" htmlFor="pc-date">
            <Input
              id="pc-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </Field>
          <Field label="Start" htmlFor="pc-start" hint={res ? `${cityOf(tz)} time` : undefined}>
            <Input
              id="pc-start"
              type="time"
              step={300}
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label="End" htmlFor="pc-end">
            <Input
              id="pc-end"
              type="time"
              step={300}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        <FormError error={simulate.error ?? users.error} />
        <Button disabled={!ready || simulate.isPending} onClick={run}>
          {simulate.isPending ? 'Checking…' : 'Check'}
        </Button>
      </Card>
      {result && item && (
        <Card className="space-y-2" aria-live="polite">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium">
              {result.user.displayName}:{' '}
              <Badge tone={OUTCOME[item.policy.outcome].tone}>
                {OUTCOME[item.policy.outcome].label}
              </Badge>
            </p>
            <span className="text-sm tabular-nums">
              {formatMoney(item.price.amountMinor, item.price.currency)}
            </span>
          </div>
          {!item.available && <p className="text-sm font-medium">Not free at that time:</p>}
          <ConflictList conflicts={item.conflicts} timezone={tz} />
          <PolicyReasons reasons={item.policy.reasons} />
          {item.available && item.policy.reasons.length === 0 && (
            <p className="text-sm text-muted-foreground">No rule stands in the way.</p>
          )}
        </Card>
      )}
    </div>
  );
}
