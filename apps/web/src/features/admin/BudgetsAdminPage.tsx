import { Fragment, useMemo, useState } from 'react';
import { Link } from 'react-router';
import type { BudgetSummary, LedgerKind } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Card, Empty, PageHeader, Table, Td, Th } from '@/components/ui/layout';
import { useMeData } from '@/features/auth/useMe';
import {
  useAdjust,
  useAdminBudgets,
  useAllocate,
  useLedger,
  useTopUp,
} from '@/features/budgets/queries';
import { formatMoney, parseMajorToMinor } from '@/lib/money';
import { shiftPeriod } from '@/lib/period';
import { formatMoment } from '@/lib/time';

const KIND: Record<LedgerKind, string> = {
  allocation: 'Allocation',
  top_up: 'Top-up',
  reserve: 'Reserved',
  release_reservation: 'Reservation released',
  commit: 'Spent',
  refund: 'Refunded',
  adjustment: 'Adjustment',
};

/** T4.5: allocate per period, top up, adjust and read the ledger (org admins). */
export function BudgetsAdminPage() {
  const [periodStart, setPeriodStart] = useState<string | undefined>();
  const q = useAdminBudgets(periodStart);
  const data = q.data;
  const [open, setOpen] = useState<string | null>(null);
  const move = (n: number) =>
    data && setPeriodStart(shiftPeriod(data.period.start, data.periodKind, n));
  return (
    <div className="space-y-4">
      <PageHeader
        title={data ? `Budgets · ${data.period.label}` : 'Budgets'}
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm" disabled={!data} onClick={() => move(-1)}>
              ← Previous
            </Button>
            <Button variant="outline" size="sm" disabled={!data} onClick={() => move(1)}>
              Next →
            </Button>
          </div>
        }
      />
      <p className="text-sm text-muted-foreground">
        A group with no budget for a period has nothing to spend: anything with a price it books
        then needs your approval, and approving records a top-up for the extra.
      </p>
      <FormError error={q.error} />
      {data && data.items.length === 0 && <Empty>No groups yet.</Empty>}
      {data && data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Group</Th>
              <Th className="text-right">Allocated</Th>
              <Th className="text-right">Spent</Th>
              <Th className="text-right">Waiting</Th>
              <Th className="text-right">Available</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {data.items.map((b) => {
              const c = b.allocated.currency;
              const key = b.group.id;
              return (
                <Fragment key={key}>
                  <tr>
                    <Td>{b.group.name}</Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(b.allocated.amountMinor, c)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(b.committed.amountMinor, c)}
                    </Td>
                    <Td className="text-right tabular-nums">
                      {formatMoney(b.reserved.amountMinor, c)}
                    </Td>
                    <Td
                      className={`text-right tabular-nums ${b.available.amountMinor < 0 ? 'text-amber-800' : ''}`}
                    >
                      {formatMoney(b.available.amountMinor, c)}
                    </Td>
                    <Td className="text-right">
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={open === key}
                        onClick={() => setOpen(open === key ? null : key)}
                      >
                        {open === key ? 'Close' : b.hasAllocation ? 'Manage' : 'Allocate'}
                      </Button>
                    </Td>
                  </tr>
                  {open === key && (
                    <tr>
                      <td colSpan={6} className="bg-muted/30 p-3">
                        <BudgetPanel b={b} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </Table>
      )}
    </div>
  );
}

function BudgetPanel({ b }: { b: BudgetSummary }) {
  const { organization } = useMeData();
  const c = organization.currency;
  return (
    <div className="space-y-4">
      {b.hasAllocation ? <MoneyForms b={b} currency={c} /> : <AllocateForm b={b} currency={c} />}
      {b.id && <Ledger id={b.id} />}
    </div>
  );
}

function AllocateForm({ b, currency }: { b: BudgetSummary; currency: string }) {
  const allocate = useAllocate();
  const [amount, setAmount] = useState('');
  const minor = parseMajorToMinor(amount, currency);
  const id = `alloc-${b.group.id}`;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (minor && minor > 0)
          allocate.mutate({ groupId: b.group.id, periodStart: b.period.start, amountMinor: minor });
      }}
    >
      <Field label={`Allocate to ${b.group.name} for ${b.period.label} (${currency})`} htmlFor={id}>
        <Input
          id={id}
          inputMode="decimal"
          className="w-40"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={!minor || allocate.isPending}>
        Allocate
      </Button>
      <p className="w-full text-xs text-muted-foreground">
        Allocate once per period. Later changes are top-ups or adjustments, so the history stays.
      </p>
      <div className="w-full">
        <FormError error={allocate.error} />
      </div>
    </form>
  );
}

function MoneyForms({ b, currency }: { b: BudgetSummary; currency: string }) {
  const topUp = useTopUp();
  const adjust = useAdjust();
  const [kind, setKind] = useState<'top_up' | 'add' | 'remove'>('top_up');
  const [amount, setAmount] = useState('');
  const [memo, setMemo] = useState('');
  const minor = parseMajorToMinor(amount, currency);
  // One key per top-up the admin means; a retry after a network error reuses it.
  const key = useMemo(() => crypto.randomUUID(), [b.id, amount, memo, kind]);
  const busy = topUp.isPending || adjust.isPending;
  const ok = !!minor && minor > 0 && memo.trim().length > 0;
  const id = b.id!;
  const submit = () => {
    if (!ok) return;
    const done = { onSuccess: () => (setAmount(''), setMemo('')) };
    if (kind === 'top_up') topUp.mutate({ id, amountMinor: minor, memo, key }, done);
    else adjust.mutate({ id, amountMinor: kind === 'add' ? minor : -minor, memo }, done);
  };
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Field label="Change" htmlFor={`k-${id}`}>
        <Select
          id={`k-${id}`}
          value={kind}
          onChange={(e) => setKind(e.target.value as typeof kind)}
        >
          <option value="top_up">Top up (approved extra spend)</option>
          <option value="add">Correct upwards</option>
          <option value="remove">Correct downwards</option>
        </Select>
      </Field>
      <Field label={`Amount (${currency})`} htmlFor={`a-${id}`}>
        <Input
          id={`a-${id}`}
          inputMode="decimal"
          className="w-32"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </Field>
      <Field label="Reason" htmlFor={`m-${id}`}>
        <Input
          id={`m-${id}`}
          className="w-64"
          maxLength={500}
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
        />
      </Field>
      <Button type="submit" disabled={!ok || busy}>
        Save
      </Button>
      <div className="w-full">
        <FormError error={topUp.error ?? adjust.error} />
      </div>
    </form>
  );
}

function Ledger({ id }: { id: string }) {
  const { organization } = useMeData();
  const q = useLedger(id);
  const rows = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <Card className="space-y-2 p-3">
      <h3 className="text-sm font-medium">Ledger</h3>
      <FormError error={q.error} />
      {rows.length === 0 && !q.isPending && (
        <p className="text-sm text-muted-foreground">No entries yet.</p>
      )}
      {rows.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>What</Th>
              <Th className="text-right">Amount</Th>
              <Th>Booking</Th>
              <Th>By</Th>
              <Th>Reason</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap">
                  {formatMoment(e.createdAt, organization.timezone)}
                </Td>
                <Td>{KIND[e.kind]}</Td>
                <Td className="text-right tabular-nums">
                  {formatMoney(e.amount.amountMinor, e.amount.currency)}
                </Td>
                <Td>
                  {e.item ? (
                    <Link to={`/bookings/${e.item.requestId}`} className="hover:underline">
                      {e.item.resourceName}
                    </Link>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td>{e.createdBy?.displayName ?? (e.actorKind === 'system' ? 'System' : '—')}</Td>
                <Td>{e.memo}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      {q.hasNextPage && (
        <Button
          variant="outline"
          size="sm"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </Card>
  );
}
