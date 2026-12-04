import { useState } from 'react';
import { BudgetMeter } from '@/components/budget/BudgetMeter';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form';
import { Card, Empty, PageHeader } from '@/components/ui/layout';
import { shiftPeriod } from '@/lib/period';
import { useMyBudgets } from './queries';

/** US-E6: my groups' budgets for a period: allocated, spent, waiting and available. */
export function BudgetsPage() {
  const [periodStart, setPeriodStart] = useState<string | undefined>();
  const q = useMyBudgets(periodStart);
  const data = q.data;
  const move = (n: number) =>
    data && setPeriodStart(shiftPeriod(data.period.start, data.periodKind, n));
  return (
    <div className="mx-auto max-w-3xl">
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
      <FormError error={q.error} />
      {q.isPending && <p className="text-muted-foreground">Loading…</p>}
      {data && data.items.length === 0 && (
        <Empty>You're not in any group yet, so there is no budget to show.</Empty>
      )}
      <ul className="space-y-3">
        {data?.items.map((b) => (
          <li key={b.group.id}>
            <Card className="space-y-2">
              <h2 className="font-medium">{b.group.name}</h2>
              {b.hasAllocation || b.id ? (
                <BudgetMeter b={b} />
              ) : (
                <p className="text-sm text-muted-foreground">
                  No budget for this period. Anything with a price needs an administrator's
                  approval.
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
