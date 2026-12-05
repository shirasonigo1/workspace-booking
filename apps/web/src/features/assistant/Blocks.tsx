import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import type { AssistantProposal, BookingRequest, PolicyRules, RenderedBlock } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/layout';
import { FormError } from '@/components/ui/form';
import { BudgetImpactView, BudgetMeter } from '@/components/budget/BudgetMeter';
import { ConflictList, PolicyReasons, StatusBadge } from '@/components/booking/status';
import { AvailabilityGrid } from '@/features/book/AvailabilityGrid';
import { ResourceCard } from '@/features/book/ResourceCard';
import { useDraft } from '@/features/book/draft';
import { catalogResourceQuery, useCatalogResource } from '@/features/book/queries';
import { formatMoney } from '@/lib/money';
import { browserZone, formatMoment, formatRange, localHint } from '@/lib/time';
import { paragraphs, type Inline } from './text';
import { useConfirmProposal, useDiscardProposal } from './queries';

/**
 * Renders hydrated assistant blocks with the same components the manual screens use
 * (ADR-0011, UX_DESIGN §3). Everything shown except text comes from the API, not the model.
 */
export function AssistantBlocks({
  blocks,
  onReply,
  latest,
}: {
  blocks: RenderedBlock[];
  /** Sends a message as the user (clarification chips, grid slots). */
  onReply: (text: string) => void;
  /** Chips only on the latest reply: answering an old question would confuse the thread. */
  latest: boolean;
}) {
  return (
    <div className="space-y-3">
      {blocks.map((b, i) => (
        <Block key={i} b={b} onReply={onReply} latest={latest} />
      ))}
    </div>
  );
}

function Block({
  b,
  onReply,
  latest,
}: {
  b: RenderedBlock;
  onReply: (text: string) => void;
  latest: boolean;
}) {
  switch (b.type) {
    case 'text':
      return <Markdown text={b.markdown} />;
    case 'clarification':
      return (
        <div className="space-y-2">
          <Markdown text={b.question} />
          {latest && b.options && b.options.length > 0 && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Quick replies">
              {b.options.map((o) => (
                <Button key={o.value} variant="outline" size="sm" onClick={() => onReply(o.label)}>
                  {o.label}
                </Button>
              ))}
            </div>
          )}
        </div>
      );
    case 'resource_cards':
      return (
        <div className="space-y-2">
          {b.startsAt && b.endsAt && b.resources[0] && (
            <p className="text-sm text-muted-foreground">
              Free {formatRange(b.startsAt, b.endsAt, b.resources[0].timezone)}
            </p>
          )}
          <div className="grid gap-2 sm:grid-cols-2">
            {b.resources.map((r) => (
              <ResourceCard key={r.id} resource={r} />
            ))}
          </div>
        </div>
      );
    case 'availability_grid':
      return (
        <div className="space-y-3">
          {b.resources.map(({ resource, availability }) => (
            <div key={resource.id} className="space-y-1">
              <p className="text-sm font-medium">
                <Link to={`/book/${resource.id}`} className="hover:underline">
                  {resource.name}
                </Link>
              </p>
              <AvailabilityGrid
                availability={availability}
                weekStart={b.date}
                days={1}
                now={new Date()}
                wanted={1}
                selection={null}
                onPick={(start) =>
                  onReply(`Book ${resource.name} at ${formatMoment(start, availability.timezone)}`)
                }
              />
            </div>
          ))}
        </div>
      );
    case 'booking_proposal':
      return <ProposalCard proposal={b.proposal} />;
    case 'policy_explanation':
      return (
        <Card className="space-y-2">
          {b.resource && <p className="font-medium">Rules for {b.resource.name}</p>}
          {b.rules && <RulesList rules={b.rules} />}
          {b.proposal?.preview?.items.map((p) => (
            <div key={p.index}>
              <PolicyReasons reasons={p.policy.reasons} />
            </div>
          ))}
        </Card>
      );
    case 'budget_summary':
      return (
        <div className="space-y-3">
          {b.budgets.map((x) => (
            <Card key={`${x.group.id}-${x.period.start}`} className="space-y-2">
              <p className="text-sm font-medium">
                {x.group.name}, {x.period.label}
              </p>
              {x.hasAllocation ? (
                <BudgetMeter b={x} />
              ) : (
                <p className="text-sm text-muted-foreground">No budget allocated yet.</p>
              )}
            </Card>
          ))}
        </div>
      );
    case 'booking_list':
      return (
        <ul className="divide-y rounded-lg border text-sm">
          {b.items.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
              <Link to={`/bookings/${i.requestId}`} className="font-medium hover:underline">
                {i.resource.name}
              </Link>
              <span>{formatRange(i.startsAt, i.endsAt, i.timezone)}</span>
              <StatusBadge status={i.status} />
            </li>
          ))}
        </ul>
      );
  }
}

function InlineText({ parts }: { parts: Inline[] }) {
  return parts.map((p, i) =>
    p.kind === 'bold' ? (
      <strong key={i}>{p.text}</strong>
    ) : p.kind === 'link' ? (
      <Link key={i} to={p.href} className="underline">
        {p.text}
      </Link>
    ) : (
      <span key={i}>{p.text}</span>
    ),
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="space-y-2 text-sm">
      {paragraphs(text).map((p, i) =>
        p.kind === 'p' ? (
          <p key={i}>
            <InlineText parts={p.inline} />
          </p>
        ) : (
          <ul key={i} className="list-disc pl-5">
            {p.items.map((item, j) => (
              <li key={j}>
                <InlineText parts={item} />
              </li>
            ))}
          </ul>
        ),
      )}
    </div>
  );
}

const minutes = (m: number) =>
  m % 1440 === 0 ? `${m / 1440} days` : m % 60 === 0 ? `${m / 60} h` : `${m} min`;
const RULE_TEXT: Record<string, (v: unknown) => string> = {
  minLeadMinutes: (v) => `Book at least ${minutes(Number(v))} ahead`,
  maxLeadDays: (v) => `Book at most ${String(v)} days ahead`,
  minDurationMin: (v) => `At least ${minutes(Number(v))} per booking`,
  maxDurationMin: (v) => `At most ${minutes(Number(v))} per booking`,
  openingHours: () => 'Only within opening hours',
  maxActivePerUser: (v) => `At most ${String(v)} upcoming bookings per person`,
};

function RulesList({ rules }: { rules: PolicyRules }) {
  const line = (field: string, value: unknown) =>
    (RULE_TEXT[field] ?? ((v: unknown) => `${field}: ${JSON.stringify(v)}`))(value);
  const hard = Object.entries(rules.hard);
  const soft = Object.entries(rules.soft);
  if (hard.length + soft.length + rules.approvals.length === 0) {
    return <p className="text-sm">No booking rules apply.</p>;
  }
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-sm">
      {hard.map(([f, r]) => (
        <li key={`h-${f}`}>
          {line(f, r.value)} <span className="text-muted-foreground">({r.rule})</span>
        </li>
      ))}
      {soft.map(([f, r]) => (
        <li key={`s-${f}`}>
          {line(f, r.value)}, otherwise an administrator approves{' '}
          <span className="text-muted-foreground">({r.rule})</span>
        </li>
      ))}
      {rules.approvals.map((a) => (
        <li key={`a-${a.rule}`}>
          {a.when === 'always'
            ? 'Every booking needs an administrator’s approval'
            : `Bookings over ${a.threshold} need an administrator’s approval`}{' '}
          <span className="text-muted-foreground">({a.rule})</span>
        </li>
      ))}
    </ul>
  );
}

const STATUS_TEXT: Record<AssistantProposal['status'], string> = {
  open: 'Not booked yet',
  confirmed: 'Booked',
  discarded: 'Discarded',
  expired: 'Expired',
};

/**
 * A proposal is never a booking until the user presses Confirm (ADR-0010). The preview is from
 * when it was made; confirming checks everything again.
 */
export function ProposalCard({ proposal: p }: { proposal: AssistantProposal }) {
  const confirm = useConfirmProposal(p);
  const discard = useDiscardProposal(p);
  // One key per card: a retry after a network error replays instead of booking twice.
  const key = useMemo(() => crypto.randomUUID(), [p.id]);
  const [result, setResult] = useState<BookingRequest | null>(null);
  const open = p.status === 'open' && Date.parse(p.expiresAt) > Date.now();
  const status = p.status === 'open' && !open ? 'expired' : p.status;

  return (
    <Card className="space-y-3" aria-label="Booking proposal">
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium">
          {p.kind === 'create'
            ? (p.draft?.title ?? 'New booking')
            : p.kind === 'modify'
              ? 'Change a booking'
              : 'Cancel a booking'}
        </p>
        <Badge tone={status === 'confirmed' ? 'good' : status === 'open' ? 'warn' : 'neutral'}>
          {STATUS_TEXT[status]}
        </Badge>
      </div>

      {p.kind === 'create' && p.draft && (
        <ul className="space-y-2">
          {p.draft.items.map((item, i) => (
            <ProposalItem
              key={i}
              item={item}
              preview={open ? p.preview?.items.find((x) => x.index === i) : undefined}
            />
          ))}
        </ul>
      )}
      {p.kind !== 'create' && p.change && (
        <p className="text-sm">
          {p.kind === 'cancel'
            ? 'Cancels one of your bookings.'
            : p.change.startsAt && p.change.endsAt
              ? `New time: ${formatRange(p.change.startsAt, p.change.endsAt, browserZone())}`
              : 'Changes one of your bookings.'}
          {p.change.quantity !== null && ` Quantity: ${p.change.quantity}.`}
        </p>
      )}

      {p.preview && p.status === 'open' && (
        <div className="space-y-1 border-t pt-2 text-sm">
          <p>
            Total:{' '}
            <span className="font-medium tabular-nums">
              {formatMoney(p.preview.total.amountMinor, p.preview.total.currency)}
            </span>
          </p>
          {p.preview.budget && <BudgetImpactView impact={p.preview.budget} />}
        </div>
      )}

      {result && (
        <div className="space-y-1 text-sm" role="status">
          {result.items.map((i) => (
            <p key={i.id} className="flex items-center gap-2">
              <StatusBadge status={i.status} /> {i.resource.name}
            </p>
          ))}
        </div>
      )}
      {p.status === 'confirmed' && p.resultRequestId && (
        <Link to={`/bookings/${p.resultRequestId}`} className="text-sm underline">
          View the booking
        </Link>
      )}

      <FormError error={confirm.error ?? discard.error} />

      {open && (
        <ProposalActions
          proposal={p}
          busy={confirm.isPending || discard.isPending}
          onConfirm={() => confirm.mutate({ key }, { onSuccess: setResult })}
          onDiscard={() => discard.mutate()}
        />
      )}
      {open && (
        <p className="text-xs text-muted-foreground">
          Nothing is booked until you confirm. This proposal expires at{' '}
          {formatMoment(p.expiresAt, browserZone())}.
        </p>
      )}
    </Card>
  );
}

function ProposalActions({
  proposal: p,
  busy,
  onConfirm,
  onDiscard,
}: {
  proposal: AssistantProposal;
  busy: boolean;
  onConfirm: () => void;
  onDiscard: () => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button onClick={onConfirm} disabled={busy}>
        {p.kind === 'cancel' ? 'Confirm cancellation' : 'Confirm'}
      </Button>
      {p.kind === 'create' && p.draft && <EditInDraft proposal={p} disabled={busy} />}
      <Button variant="ghost" onClick={onDiscard} disabled={busy}>
        Discard
      </Button>
    </div>
  );
}

/** "Edit": the proposal's items go into the manual booking draft (UX_DESIGN §4.1). */
function EditInDraft({
  proposal: p,
  disabled,
}: {
  proposal: AssistantProposal;
  disabled: boolean;
}) {
  const { add, set } = useDraft();
  const navigate = useNavigate();
  const resources = useQueries({
    queries: p.draft!.items.map((i) => catalogResourceQuery(i.resourceId)),
  }).map((q) => q.data);
  const ready = resources.every((r) => r !== undefined);
  return (
    <Button
      variant="outline"
      disabled={disabled || !ready}
      onClick={() => {
        p.draft!.items.forEach((i, n) => {
          const r = resources[n]!;
          add({
            resource: {
              id: r.id,
              name: r.name,
              typeName: r.type.name,
              bookingMode: r.type.bookingMode,
              timezone: r.timezone,
              quantity: r.quantity,
              priceModel: r.priceModel,
            },
            startsAt: p.draft!.items[n]!.startsAt,
            endsAt: p.draft!.items[n]!.endsAt,
            quantity: i.quantity,
          });
        });
        set({
          title: p.draft!.title,
          ...(p.draft!.budgetGroupId && { budgetGroupId: p.draft!.budgetGroupId }),
        });
        void navigate('/book/draft');
      }}
    >
      Edit in booking form
    </Button>
  );
}

function ProposalItem({
  item,
  preview,
}: {
  item: NonNullable<AssistantProposal['draft']>['items'][number];
  preview: NonNullable<AssistantProposal['preview']>['items'][number] | undefined;
}) {
  const r = useCatalogResource(item.resourceId).data;
  const tz = r?.timezone ?? browserZone();
  return (
    <li className="space-y-1 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{r?.name ?? 'Loading…'}</span>
        {item.quantity > 1 && <span>× {item.quantity}</span>}
        {preview && <PreviewBadge p={preview} />}
        {preview && preview.price.amountMinor > 0 && (
          <span className="tabular-nums text-muted-foreground">
            {formatMoney(preview.price.amountMinor, preview.price.currency)}
          </span>
        )}
      </div>
      <p>
        {formatRange(item.startsAt, item.endsAt, tz)}{' '}
        <span className="text-muted-foreground">{localHint(item.startsAt, item.endsAt, tz)}</span>
      </p>
      {preview && (
        <>
          <ConflictList conflicts={preview.conflicts} timezone={tz} />
          <PolicyReasons reasons={preview.policy.reasons} />
        </>
      )}
    </li>
  );
}

function PreviewBadge({ p }: { p: NonNullable<AssistantProposal['preview']>['items'][number] }) {
  if (!p.available) return <Badge tone="warn">Not available</Badge>;
  if (p.policy.outcome === 'denied') return <Badge tone="warn">Not allowed</Badge>;
  if (p.policy.outcome === 'needs_approval') return <Badge tone="warn">Needs approval</Badge>;
  return <Badge tone="good">Available</Badge>;
}
