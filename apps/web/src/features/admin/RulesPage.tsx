import { useState } from 'react';
import type { ApprovalRule, BookingRule, RuleScope } from '@wb/shared';
import { Button } from '@/components/ui/button';
import { Field, FormError, Select } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import {
  Badge,
  Card,
  ConfirmButton,
  Empty,
  PageHeader,
  Table,
  Td,
  Th,
} from '@/components/ui/layout';
import { useMeData } from '@/features/auth/useMe';
import { formatMoney, parseMajorToMinor } from '@/lib/money';
import {
  useApprovalRules,
  useBookingRules,
  useCreateApprovalRule,
  useCreateBookingRule,
  useDeleteApprovalRule,
  useDeleteBookingRule,
  useLocations,
  useResources,
  useTypes,
  useUpdateBookingRule,
} from './queries';

const SCOPE_LABEL: Record<RuleScope['kind'], string> = {
  organization: 'Everything',
  resource_type: 'Type',
  location: 'Location',
  resource: 'Resource',
};

function useScopeNames() {
  const types = useTypes();
  const locations = useLocations();
  const resources = useResources();
  const targets: Record<
    Exclude<RuleScope['kind'], 'organization'>,
    { id: string; name: string }[]
  > = {
    resource_type: types.data?.items ?? [],
    location: locations.data?.items ?? [],
    resource: resources.data?.items ?? [],
  };
  const label = (s: RuleScope) =>
    s.kind === 'organization'
      ? 'Everything'
      : `${SCOPE_LABEL[s.kind]}: ${targets[s.kind].find((t) => t.id === s.id)?.name ?? '…'}`;
  return { targets, label };
}

function ScopePicker({
  idPrefix,
  scope,
  onChange,
}: {
  idPrefix: string;
  scope: { kind: RuleScope['kind']; id: string };
  onChange: (s: { kind: RuleScope['kind']; id: string }) => void;
}) {
  const { targets } = useScopeNames();
  return (
    <>
      <Field label="Applies to" htmlFor={`${idPrefix}-kind`}>
        <Select
          id={`${idPrefix}-kind`}
          value={scope.kind}
          onChange={(e) => onChange({ kind: e.target.value as RuleScope['kind'], id: '' })}
        >
          {Object.entries(SCOPE_LABEL).map(([k, l]) => (
            <option key={k} value={k}>
              {l}
            </option>
          ))}
        </Select>
      </Field>
      {scope.kind !== 'organization' && (
        <Field label="Which" htmlFor={`${idPrefix}-target`}>
          <Select
            id={`${idPrefix}-target`}
            value={scope.id}
            onChange={(e) => onChange({ ...scope, id: e.target.value })}
          >
            <option value="">Choose…</option>
            {targets[scope.kind].map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </Field>
      )}
    </>
  );
}

const toScope = (s: { kind: RuleScope['kind']; id: string }): RuleScope =>
  s.kind === 'organization' ? { kind: 'organization', id: null } : { kind: s.kind, id: s.id };
const scopeReady = (s: { kind: RuleScope['kind']; id: string }) =>
  s.kind === 'organization' || s.id !== '';

const LIMITS = [
  ['minLeadMinutes', 'Book at least … minutes ahead'],
  ['maxLeadDays', 'At most … days ahead'],
  ['minDurationMin', 'Minimum length (minutes)'],
  ['maxDurationMin', 'Maximum length (minutes)'],
  ['maxActivePerUser', 'Active bookings per person'],
] as const;
type LimitKey = (typeof LIMITS)[number][0];

function limitsText(r: BookingRule): string {
  const parts: string[] = [];
  if (r.minLeadMinutes != null) parts.push(`≥ ${r.minLeadMinutes} min ahead`);
  if (r.maxLeadDays != null) parts.push(`≤ ${r.maxLeadDays} days ahead`);
  if (r.minDurationMin != null) parts.push(`≥ ${r.minDurationMin} min`);
  if (r.maxDurationMin != null) parts.push(`≤ ${r.maxDurationMin} min`);
  if (r.maxActivePerUser != null) parts.push(`≤ ${r.maxActivePerUser} active per person`);
  if (r.openingHours) parts.push('opening hours');
  return parts.join(' · ') || '—';
}

/** T3.7, ADR-0017: hard rules refuse; soft rules and approval rules send the booking to approval. */
export function RulesPage() {
  return (
    <div className="space-y-10">
      <BookingRulesSection />
      <ApprovalRulesSection />
    </div>
  );
}

function BookingRulesSection() {
  const rules = useBookingRules();
  const create = useCreateBookingRule();
  const update = useUpdateBookingRule();
  const del = useDeleteBookingRule();
  const { label } = useScopeNames();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<{ kind: RuleScope['kind']; id: string }>({
    kind: 'organization',
    id: '',
  });
  const [enforcement, setEnforcement] = useState<'hard' | 'soft'>('hard');
  const [limits, setLimits] = useState<Partial<Record<LimitKey, string>>>({});
  const numbers = Object.fromEntries(
    Object.entries(limits)
      .filter(([, v]) => v !== undefined && v.trim() !== '')
      .map(([k, v]) => [k, Number(v)]),
  );
  const valid =
    name.trim() !== '' &&
    scopeReady(scope) &&
    Object.keys(numbers).length > 0 &&
    Object.values(numbers).every((n) => Number.isInteger(n) && n >= 0);

  return (
    <section className="space-y-4">
      <PageHeader title="Booking rules" />
      <p className="text-sm text-muted-foreground">
        For each limit the most specific rule wins (resource, then location, then type, then
        everything). <strong>Refuse</strong> rules block a booking; <strong>Ask approval</strong>{' '}
        rules let it through as pending until an organisation admin decides. Opening hours are set
        through the API for now.
      </p>
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-4">
          <Field label="Name" htmlFor="br-name">
            <Input id="br-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <ScopePicker idPrefix="br" scope={scope} onChange={setScope} />
          <Field label="When broken" htmlFor="br-enf">
            <Select
              id="br-enf"
              value={enforcement}
              onChange={(e) => setEnforcement(e.target.value as 'hard' | 'soft')}
            >
              <option value="hard">Refuse</option>
              <option value="soft">Ask approval</option>
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 md:grid-cols-5">
          {LIMITS.map(([k, l]) => (
            <Field key={k} label={l} htmlFor={`br-${k}`}>
              <Input
                id={`br-${k}`}
                type="number"
                min={0}
                value={limits[k] ?? ''}
                onChange={(e) => setLimits({ ...limits, [k]: e.target.value })}
              />
            </Field>
          ))}
        </div>
        <FormError error={create.error ?? update.error ?? del.error ?? rules.error} />
        <Button
          disabled={!valid || create.isPending}
          onClick={() =>
            create.mutate(
              { name: name.trim(), scope: toScope(scope), enforcement, ...numbers },
              {
                onSuccess: () => {
                  setName('');
                  setLimits({});
                },
              },
            )
          }
        >
          Add rule
        </Button>
      </Card>
      {rules.data?.items.length === 0 && (
        <Empty>No booking rules: anything bookable is allowed.</Empty>
      )}
      {rules.data && rules.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Applies to</Th>
              <Th>Limits</Th>
              <Th>When broken</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rules.data.items.map((r) => (
              <tr key={r.id}>
                <Td>{r.name}</Td>
                <Td>{label(r.scope)}</Td>
                <Td>{limitsText(r)}</Td>
                <Td>
                  <Badge tone={r.enforcement === 'hard' ? 'neutral' : 'warn'}>
                    {r.enforcement === 'hard' ? 'Refuse' : 'Ask approval'}
                  </Badge>{' '}
                  <button
                    type="button"
                    className="text-xs hover:underline"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate({
                        id: r.id,
                        body: { enforcement: r.enforcement === 'hard' ? 'soft' : 'hard' },
                      })
                    }
                  >
                    switch
                  </button>
                </Td>
                <Td className="text-right">
                  <ConfirmButton
                    label="Delete"
                    confirmLabel="Delete rule"
                    onConfirm={() => del.mutate(r.id)}
                  />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}

function ApprovalRulesSection() {
  const { organization } = useMeData();
  const currency = organization.currency;
  const rules = useApprovalRules();
  const create = useCreateApprovalRule();
  const del = useDeleteApprovalRule();
  const { label } = useScopeNames();
  const [name, setName] = useState('');
  const [scope, setScope] = useState<{ kind: RuleScope['kind']; id: string }>({
    kind: 'resource_type',
    id: '',
  });
  const [trigger, setTrigger] = useState<ApprovalRule['trigger']>('cost_over');
  const [amount, setAmount] = useState('');
  const threshold = trigger === 'cost_over' ? parseMajorToMinor(amount, currency) : null;
  const valid =
    name.trim() !== '' && scopeReady(scope) && (trigger === 'always' || threshold !== null);

  return (
    <section className="space-y-4">
      <PageHeader title="Approval rules" />
      <p className="text-sm text-muted-foreground">
        Every matching rule applies. A booking item that matches one waits for an organisation
        admin, holding its slot for up to 48 hours.
      </p>
      <Card className="space-y-3">
        <div className="grid gap-3 md:grid-cols-5">
          <Field label="Name" htmlFor="ar-name">
            <Input id="ar-name" value={name} onChange={(e) => setName(e.target.value)} />
          </Field>
          <ScopePicker idPrefix="ar" scope={scope} onChange={setScope} />
          <Field label="Needs approval" htmlFor="ar-trigger">
            <Select
              id="ar-trigger"
              value={trigger}
              onChange={(e) => setTrigger(e.target.value as ApprovalRule['trigger'])}
            >
              <option value="cost_over">When it costs more than</option>
              <option value="always">Always</option>
            </Select>
          </Field>
          {trigger === 'cost_over' && (
            <Field label={`Amount (${currency})`} htmlFor="ar-amount">
              <Input
                id="ar-amount"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                aria-invalid={amount !== '' && threshold === null}
              />
            </Field>
          )}
        </div>
        <FormError error={create.error ?? del.error ?? rules.error} />
        <Button
          disabled={!valid || create.isPending}
          onClick={() =>
            create.mutate(
              {
                name: name.trim(),
                scope: toScope(scope),
                trigger,
                ...(trigger === 'cost_over' && { thresholdMinor: threshold }),
              },
              {
                onSuccess: () => {
                  setName('');
                  setAmount('');
                },
              },
            )
          }
        >
          Add rule
        </Button>
      </Card>
      {rules.data?.items.length === 0 && (
        <Empty>No approval rules: everything allowed confirms straight away.</Empty>
      )}
      {rules.data && rules.data.items.length > 0 && (
        <Table>
          <thead>
            <tr>
              <Th>Name</Th>
              <Th>Applies to</Th>
              <Th>Needs approval</Th>
              <Th />
            </tr>
          </thead>
          <tbody>
            {rules.data.items.map((r) => (
              <tr key={r.id}>
                <Td>{r.name}</Td>
                <Td>{label(r.scope)}</Td>
                <Td>
                  {r.trigger === 'always'
                    ? 'Always'
                    : `Over ${formatMoney(r.thresholdMinor ?? 0, currency)}`}
                </Td>
                <Td className="text-right">
                  <ConfirmButton
                    label="Delete"
                    confirmLabel="Delete rule"
                    onConfirm={() => del.mutate(r.id)}
                  />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </section>
  );
}
