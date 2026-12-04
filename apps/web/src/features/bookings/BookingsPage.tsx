import { Link, useSearchParams } from 'react-router';
import { BookingScope, type BookingRequest } from '@wb/shared';
import { StatusBadge } from '@/components/booking/status';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/ui/form';
import { Card, Empty, PageHeader } from '@/components/ui/layout';
import { formatMoney } from '@/lib/money';
import { cn } from '@/lib/utils';
import { cityOf, formatRange } from '@/lib/time';
import { useBookingList } from './queries';

const TABS: { scope: BookingScope; label: string; empty: string }[] = [
  { scope: 'upcoming', label: 'Upcoming', empty: 'No upcoming bookings.' },
  { scope: 'pending', label: 'Pending', empty: 'Nothing is waiting for approval.' },
  { scope: 'past', label: 'Past', empty: 'No past bookings yet.' },
];

function RequestRow({ r }: { r: BookingRequest }) {
  return (
    <li>
      <Card className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <Link to={`/bookings/${r.id}`} className="font-medium hover:underline">
            {r.title}
          </Link>
          <span className="text-sm tabular-nums">
            {formatMoney(r.total.amountMinor, r.total.currency)}
          </span>
        </div>
        <ul className="space-y-1 text-sm">
          {r.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2">
              <StatusBadge status={i.status} />
              <span>{i.resource.name}</span>
              <span className="text-muted-foreground">
                {formatRange(i.startsAt, i.endsAt, i.timezone)} ({cityOf(i.timezone)})
                {i.resource.bookingMode !== 'exclusive' && ` · ${i.quantity}`}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </li>
  );
}

export function BookingsPage() {
  const [params, setParams] = useSearchParams();
  const scope = BookingScope.catch('upcoming').parse(params.get('tab'));
  const list = useBookingList(scope);
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const tab = TABS.find((t) => t.scope === scope)!;

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader
        title="My bookings"
        actions={
          <Link to="/book" className="text-sm hover:underline">
            + New booking
          </Link>
        }
      />
      <div role="tablist" aria-label="Bookings" className="flex gap-1 border-b">
        {TABS.map((t) => (
          <button
            key={t.scope}
            role="tab"
            aria-selected={t.scope === scope}
            className={cn(
              '-mb-px border-b-2 px-3 py-2 text-sm',
              t.scope === scope
                ? 'border-primary font-medium'
                : 'border-transparent text-muted-foreground',
            )}
            onClick={() => setParams({ tab: t.scope })}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" className="space-y-3">
        <FormError error={list.error} />
        {list.isPending ? (
          <p className="text-muted-foreground">Loading…</p>
        ) : items.length === 0 ? (
          <Empty>{tab.empty}</Empty>
        ) : (
          <ul className="space-y-3">
            {items.map((r) => (
              <RequestRow key={r.id} r={r} />
            ))}
          </ul>
        )}
        {list.hasNextPage && (
          <Button
            variant="outline"
            onClick={() => void list.fetchNextPage()}
            disabled={list.isFetchingNextPage}
          >
            Load more
          </Button>
        )}
      </div>
    </div>
  );
}
