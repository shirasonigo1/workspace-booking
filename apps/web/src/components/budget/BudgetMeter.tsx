import type { BudgetImpact, BudgetSummary } from '@wb/shared';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';

/**
 * Allocated split into committed (spent), reserved (waiting for approval) and available
 * (UX_DESIGN §2). Available can be below zero while over-budget requests wait.
 */
export function BudgetMeter({ b }: { b: BudgetSummary }) {
  const c = b.allocated.currency;
  const total = Math.max(
    b.allocated.amountMinor,
    b.committed.amountMinor + b.reserved.amountMinor,
    1,
  );
  const pct = (n: number) => `${Math.max(0, (n / total) * 100)}%`;
  const over = b.available.amountMinor < 0;
  return (
    <div className="space-y-1.5">
      <div
        className="flex h-2.5 overflow-hidden rounded-full bg-muted"
        role="img"
        aria-label={`${formatMoney(b.committed.amountMinor, c)} spent, ${formatMoney(b.reserved.amountMinor, c)} waiting, ${formatMoney(b.available.amountMinor, c)} available of ${formatMoney(b.allocated.amountMinor, c)}`}
      >
        <div className="bg-primary" style={{ width: pct(b.committed.amountMinor) }} />
        <div className="bg-amber-400" style={{ width: pct(b.reserved.amountMinor) }} />
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-sm sm:grid-cols-4">
        <Figure label="Allocated" value={formatMoney(b.allocated.amountMinor, c)} />
        <Figure label="Spent" value={formatMoney(b.committed.amountMinor, c)} />
        <Figure label="Waiting for approval" value={formatMoney(b.reserved.amountMinor, c)} />
        <Figure
          label="Available"
          value={formatMoney(b.available.amountMinor, c)}
          className={cn(over && 'text-amber-800')}
        />
      </dl>
    </div>
  );
}

function Figure({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn('tabular-nums', className)}>{value}</dd>
    </div>
  );
}

/** What a draft would do to the paying group's budget, per period (UX_DESIGN §4.4). */
export function BudgetImpactView({ impact }: { impact: BudgetImpact }) {
  if (!impact.group) return null; // the NO_BUDGET_GROUP reason on the items says why
  return (
    <div className="space-y-1 text-sm">
      {impact.lines.map((l) => {
        const c = l.charge.currency;
        const over = l.availableAfter.amountMinor < 0;
        return (
          <p key={l.period.start} className={cn(over && 'text-amber-800')}>
            {impact.group!.name}, {l.period.label}:{' '}
            <span className="tabular-nums">{formatMoney(l.availableBefore.amountMinor, c)}</span>{' '}
            available, this uses{' '}
            <span className="tabular-nums">{formatMoney(l.charge.amountMinor, c)}</span>
            {over
              ? `, which is ${formatMoney(-l.availableAfter.amountMinor, c)} over budget. An administrator has to approve the extra spend.`
              : `, leaving ${formatMoney(l.availableAfter.amountMinor, c)}.`}
          </p>
        );
      })}
    </div>
  );
}
