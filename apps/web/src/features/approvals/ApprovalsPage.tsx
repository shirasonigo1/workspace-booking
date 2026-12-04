import { useState } from 'react';
import { Link } from 'react-router';
import type { ApprovalQueueItem, ApprovalScope } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Field, FormError, Textarea } from '@/components/ui/form';
import { Badge, Card, Empty, PageHeader } from '@/components/ui/layout';
import { PolicyReasons, StatusBadge } from '@/components/booking/status';
import { formatMoney } from '@/lib/money';
import { cityOf, formatMoment, formatRange } from '@/lib/time';
import { cn } from '@/lib/utils';
import { useMeData } from '@/features/auth/useMe';
import { useApprovalQueue, useDecide } from './queries';

const DECIDED: Record<ApprovalQueueItem['status'], string> = {
  pending: 'Pending',
  approved: 'Approved',
  rejected: 'Rejected',
  expired: 'Expired',
  cancelled: 'Withdrawn',
};

/** D6: one queue for all org admins; whoever gets there first decides. */
export function ApprovalsPage() {
  const [scope, setScope] = useState<ApprovalScope>('pending');
  const q = useApprovalQueue(scope);
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Approvals" />
      <nav aria-label="Approval lists" className="mb-4 flex gap-1 border-b">
        {(['pending', 'decided'] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setScope(s)}
            aria-current={scope === s ? 'page' : undefined}
            className={cn(
              '-mb-px border-b-2 border-transparent px-3 py-2 text-sm',
              scope === s && 'border-primary font-medium',
            )}
          >
            {s === 'pending' ? 'Waiting' : 'Decided'}
          </button>
        ))}
      </nav>
      <FormError error={q.error} />
      {q.isPending && <p className="text-muted-foreground">Loading…</p>}
      {!q.isPending && items.length === 0 && (
        <Empty>
          {scope === 'pending' ? 'Nothing is waiting for approval.' : 'No decisions yet.'}
        </Empty>
      )}
      <ul className="space-y-3">
        {items.map((a) => (
          <li key={a.id}>
            <ApprovalCard a={a} />
          </li>
        ))}
      </ul>
      {q.hasNextPage && (
        <Button
          variant="outline"
          className="mt-4"
          disabled={q.isFetchingNextPage}
          onClick={() => void q.fetchNextPage()}
        >
          Show more
        </Button>
      )}
    </div>
  );
}

function ApprovalCard({ a }: { a: ApprovalQueueItem }) {
  const decide = useDecide();
  const { user } = useMeData();
  const mine = a.requester.id === user.id; // D6: someone else decides
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState('');
  const i = a.item;
  const pending = a.status === 'pending';
  const commentId = `comment-${a.id}`;
  return (
    <Card className="space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium">
            {a.requester.displayName}: {i.resource.name}{' '}
            <span className="text-sm font-normal text-muted-foreground">
              · {i.resource.typeName}
              {i.resource.locationName && ` · ${i.resource.locationName}`}
            </span>
          </p>
          <p className="text-sm">
            {formatRange(i.startsAt, i.endsAt, i.timezone)} ({cityOf(i.timezone)})
            {i.resource.bookingMode !== 'exclusive' && ` · ${i.quantity}`}
          </p>
          <p className="text-sm text-muted-foreground">
            <Link to={`/bookings/${a.request.id}`} className="hover:underline">
              {a.request.title}
            </Link>
            {i.replacesItemId && ' · a change to an existing booking'}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {pending ? (
            <StatusBadge status={i.status} />
          ) : (
            <Badge tone={a.status === 'approved' ? 'good' : 'neutral'}>{DECIDED[a.status]}</Badge>
          )}
          <span className="text-sm tabular-nums">
            {formatMoney(i.price.amountMinor, i.price.currency)}
          </span>
        </div>
      </div>
      <PolicyReasons reasons={a.reasons} />
      {a.budget && (
        <p className="text-sm text-muted-foreground">
          {a.budget.group.name} budget, {a.budget.period.label}:{' '}
          {formatMoney(a.budget.available.amountMinor, a.budget.available.currency)} available
          {pending && ' with this request counted'}
          {pending &&
            a.budget.topUp.amountMinor > 0 &&
            `. Approving adds a top-up of ${formatMoney(a.budget.topUp.amountMinor, a.budget.topUp.currency)}`}
          .
        </p>
      )}
      {pending && i.holdExpiresAt && (
        <p className="text-xs text-muted-foreground">
          Decide by {formatMoment(i.holdExpiresAt, i.timezone)}; after that the request expires and
          the slot is released.
        </p>
      )}
      {!pending && (
        <p className="text-sm text-muted-foreground">
          {a.decidedBy ? `${DECIDED[a.status]} by ${a.decidedBy.displayName}` : DECIDED[a.status]}
          {a.comment && `: “${a.comment}”`}
        </p>
      )}
      {pending && mine && (
        <p className="text-sm text-muted-foreground">
          This is your own request, so another administrator decides it.
        </p>
      )}
      {pending && !mine && !rejecting && (
        <div className="flex gap-2">
          <Button
            size="sm"
            disabled={decide.isPending}
            onClick={() => decide.mutate({ id: a.id, decision: 'approve' })}
          >
            Approve
          </Button>
          <Button size="sm" variant="outline" onClick={() => setRejecting(true)}>
            Reject…
          </Button>
        </div>
      )}
      {pending && !mine && rejecting && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            decide.mutate({ id: a.id, decision: 'reject', comment });
          }}
        >
          <Field label="Why? The requester sees this." htmlFor={commentId}>
            <Textarea
              id={commentId}
              value={comment}
              maxLength={500}
              onChange={(e) => setComment(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button size="sm" type="submit" disabled={decide.isPending || !comment.trim()}>
              Reject
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setRejecting(false)}>
              Back
            </Button>
          </div>
        </form>
      )}
      <FormError error={decide.error} />
    </Card>
  );
}
