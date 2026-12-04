import type { Alternative, BookingItemStatus, Conflict, PolicyReason } from '@wb/shared';
import { Badge } from '@/components/ui/layout';
import { formatRange } from '@/lib/time';

const STATUS: Record<BookingItemStatus, { label: string; tone: 'good' | 'warn' | 'neutral' }> = {
  confirmed: { label: 'Confirmed', tone: 'good' },
  pending_approval: { label: 'Pending approval', tone: 'warn' },
  rejected: { label: 'Rejected', tone: 'neutral' },
  expired: { label: 'Expired', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

/** Colour plus text, never colour alone (UX_DESIGN §3). */
export function StatusBadge({ status }: { status: BookingItemStatus }) {
  const s = STATUS[status];
  return <Badge tone={s.tone}>{s.label}</Badge>;
}

/**
 * Reasons exactly as the policy engine gave them; the UI doesn't invent its own.
 * Denials in red; reasons that only need an admin's approval in amber, with a label (not colour alone).
 */
export function PolicyReasons({ reasons }: { reasons: PolicyReason[] }) {
  if (reasons.length === 0) return null;
  const deny = reasons.filter((r) => r.effect === 'deny');
  const approve = reasons.filter((r) => r.effect === 'needs_approval');
  return (
    <div className="space-y-1 text-sm">
      {deny.length > 0 && (
        <ul className="list-disc pl-5 text-destructive">
          {deny.map((r, i) => (
            <li key={i}>{r.message}</li>
          ))}
        </ul>
      )}
      {approve.length > 0 && (
        <div className="text-amber-800">
          <p className="font-medium">Needs an administrator's approval:</p>
          <ul className="list-disc pl-5">
            {approve.map((r, i) => (
              <li key={i}>{r.message}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

export function ConflictList({ conflicts, timezone }: { conflicts: Conflict[]; timezone: string }) {
  if (conflicts.length === 0) return null;
  return (
    <ul className="list-disc pl-5 text-sm text-destructive">
      {conflicts.map((c, i) => (
        <li key={i}>
          {c.kind === 'booking' &&
            `${c.mine ? 'You already have it' : c.holderName ? `Booked by ${c.holderName}` : 'Busy'}: ${formatRange(c.startsAt, c.endsAt, timezone)}`}
          {c.kind === 'external' &&
            `Busy in the linked calendar: ${formatRange(c.startsAt, c.endsAt, timezone)}`}
          {c.kind === 'capacity' && `Only ${c.available} available, you asked for ${c.requested}`}
          {c.kind === 'draft' && `Overlaps item ${c.otherIndex + 1} of this booking`}
        </li>
      ))}
    </ul>
  );
}

export function Alternatives({
  alternatives,
  timezone,
  onPick,
}: {
  alternatives: Alternative[];
  timezone: string;
  onPick: (a: Alternative) => void;
}) {
  if (alternatives.length === 0) return null;
  return (
    <div className="text-sm">
      <p className="font-medium">Try instead:</p>
      <div className="mt-1 flex flex-wrap gap-2">
        {alternatives.map((a, i) => (
          <button
            key={i}
            type="button"
            className="rounded-md border px-2 py-1 hover:bg-accent"
            onClick={() => onPick(a)}
          >
            {a.kind === 'other_resource'
              ? `${a.resourceName}, same time`
              : formatRange(a.startsAt, a.endsAt, timezone)}
          </button>
        ))}
      </div>
    </div>
  );
}
