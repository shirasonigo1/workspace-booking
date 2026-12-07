/**
 * Demo company on top of the base seed (run `npm run db:seed` first). Turns the demo organisation
 * into a fictional company, "Halcyon Robotics", with more teams, people, resources, budgets and a
 * few weeks of bookings, so the app looks lived-in for a demo.
 *
 * Re-runnable: rows that already exist are left alone, and a booking is skipped when its requester
 * already has a request with the same title. Bookings go through the booking service (never raw
 * inserts), so overlap, policy, approval and budget rules all hold, exactly as for a real user.
 * Bookings in the past are made with a clock set a few days before their start.
 * All people are fictional; their emails use the reserved `.example` domain, so no mail can go out.
 */
import { randomUUID } from 'node:crypto';
import { AttributeSchema, validateAttributes, type AttributeValues } from '@wb/shared';
import { periodContaining, periodStartingOn } from '../src/modules/budget/rules';
import { createDb } from '../src/platform/db';
import { createLogger } from '../src/platform/logger';
import { createMockEmailSender } from '../src/platform/email';
import { createOutbox } from '../src/platform/outbox';
import type { Clock } from '../src/platform/clock';
import type { RequestContext } from '../src/platform/context';
import { createIdentityModule } from '../src/modules/identity';
import { createPolicyModule, localParts } from '../src/modules/policy';
import { createCatalogModule } from '../src/modules/catalog';
import { createNotificationsModule } from '../src/modules/notifications';
import { createApprovalsModule } from '../src/modules/approvals';
import { createBudgetModule } from '../src/modules/budget';
import { createBookingModule } from '../src/modules/booking';
import type { PriceModel, Role } from '../src/generated/prisma/client';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error('Needs DATABASE_URL (see docs/ENVIRONMENT.md).');
  process.exit(1);
}

const db = createDb(databaseUrl);
const logger = createLogger('warn');

const COMPANY = 'Halcyon Robotics';
const DOMAIN = 'halcyon-robotics.example';

const ADDRESSES: Record<string, string> = {
  'Head Office': '14 Foundry Lane, Riverside Innovation Park',
  'Branch Office': 'Unit 3, Larkspur Business Centre',
};

const GROUPS: [string, string][] = [
  ['Engineering', 'Product and engineering team'],
  ['Facilities', 'Facilities and resource administrators'],
  ['Sales', 'Account executives and solution engineers'],
  ['Marketing', 'Brand, content and events'],
  ['People & Operations', 'HR, finance and office operations'],
  ['Leadership', 'Executive team'],
];

/** Monthly allocation per group, in minor units (EUR cents). */
const BUDGETS: Record<string, bigint> = {
  Engineering: 200_000n,
  Facilities: 200_000n,
  Sales: 350_000n,
  Marketing: 250_000n,
  'People & Operations': 120_000n,
  Leadership: 300_000n,
};

/** Added to the base seed's grants (Engineering and Facilities). */
const GRANTS: Record<string, string[]> = {
  Engineering: ['meeting_room', 'laptop', 'catering'],
  Facilities: ['meeting_room', 'car'],
  Sales: ['meeting_room', 'car', 'catering', 'laptop'],
  Marketing: ['meeting_room', 'catering', 'laptop'],
  'People & Operations': ['meeting_room', 'catering', 'laptop'],
  Leadership: ['meeting_room', 'car', 'catering'],
};

interface Person {
  name: string;
  group: string;
  roles?: Role[];
}

const PEOPLE: Person[] = [
  { name: 'Maya Lindqvist', group: 'Leadership', roles: ['employee', 'org_admin'] },
  { name: 'Daniel Okafor', group: 'Leadership' },
  { name: 'Priya Raman', group: 'Engineering' },
  { name: 'Tomás Herrera', group: 'Engineering' },
  { name: 'Yuki Tanaka', group: 'Engineering' },
  { name: 'Lena Fischer', group: 'Engineering' },
  { name: 'Omar Haddad', group: 'Engineering' },
  { name: 'Grace Whitfield', group: 'Engineering' },
  { name: 'Noah Brennan', group: 'Facilities', roles: ['employee', 'resource_admin'] },
  { name: 'Sofia Marchetti', group: 'Facilities' },
  { name: 'Ethan Clarke', group: 'Sales' },
  { name: 'Amara Nwosu', group: 'Sales' },
  { name: 'Lucas Moreau', group: 'Sales' },
  { name: 'Hannah Kowalski', group: 'Sales' },
  { name: 'Ravi Desai', group: 'Sales' },
  { name: 'Chloe Bennett', group: 'Marketing' },
  { name: 'Mateo Silva', group: 'Marketing' },
  { name: 'Ingrid Solberg', group: 'Marketing' },
  { name: 'Fatima Zahra', group: 'People & Operations', roles: ['employee', 'org_admin'] },
  { name: 'Ben Achterberg', group: 'People & Operations' },
];

const emailOf = (name: string) =>
  `${name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z]+/g, '.')}@${DOMAIN}`;

interface ResourceSeed {
  type: string;
  location: 'Head Office' | 'Branch Office';
  name: string;
  description: string;
  capacity?: number;
  quantity?: number;
  priceModel?: PriceModel;
  unitPriceMinor?: number;
  attributes: AttributeValues;
}

/** Added to the base seed's catalog. The resource types come from the base seed. */
const RESOURCES: ResourceSeed[] = [
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Harbour',
    description: 'Large room with a whiteboard wall, next to the robotics lab',
    capacity: 12,
    attributes: { floor: 3, has_screen: true, video_conferencing: true },
  },
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Iris',
    description: 'Two-person focus booth',
    capacity: 2,
    attributes: { floor: 2, video_conferencing: true },
  },
  {
    type: 'meeting_room',
    location: 'Branch Office',
    name: 'Juniper',
    description: 'Customer demo room with a test cell behind glass',
    capacity: 6,
    attributes: { floor: 1, has_screen: true, video_conferencing: true },
  },
  {
    type: 'car',
    location: 'Head Office',
    name: 'Tesla Model Y',
    description: 'Parking level -1, charging bay 2',
    priceModel: 'per_hour',
    unitPriceMinor: 2000,
    attributes: { seats: 5, fuel: 'electric', plate: 'HR-24-EV1' },
  },
  {
    type: 'car',
    location: 'Branch Office',
    name: 'Ford Transit Custom',
    description: 'Van for moving demo robots to customer sites',
    priceModel: 'per_hour',
    unitPriceMinor: 2200,
    attributes: { seats: 3, fuel: 'petrol', plate: 'HR-22-VAN' },
  },
  {
    type: 'laptop',
    location: 'Head Office',
    name: 'Loaner laptops (macOS)',
    description: 'MacBook Pro 14", collect from the IT desk',
    quantity: 6,
    attributes: { os: 'macos' },
  },
  {
    type: 'catering',
    location: 'Head Office',
    name: 'Vegan breakfast',
    description: 'Per person: granola, fruit, pastries, coffee',
    priceModel: 'per_unit',
    unitPriceMinor: 1400,
    attributes: { lead_time_hours: 24, dietary: 'vegan' },
  },
];

/**
 * Bookings, by business day relative to the next working day (0 = next working day, -1 = the
 * working day before today, …). Times are wall-clock in the organisation's timezone.
 * A few are meant to need approval: a room over 4 h, a car over budget, catering over €100.
 */
interface BookingSeed {
  who: string;
  title: string;
  day: number;
  from: string;
  to: string;
  items: { resource: string; quantity?: number; from?: string; to?: string }[];
  notes?: string;
}

const BOOKINGS: BookingSeed[] = [
  // Past two weeks
  {
    who: 'Priya Raman',
    title: 'Sprint planning',
    day: -9,
    from: '09:30',
    to: '11:00',
    items: [{ resource: 'Boreal' }],
  },
  {
    who: 'Ethan Clarke',
    title: 'Northgate Logistics pilot review',
    day: -8,
    from: '14:00',
    to: '15:00',
    items: [{ resource: 'Elm' }],
  },
  {
    who: 'Chloe Bennett',
    title: 'Brand refresh workshop',
    day: -7,
    from: '10:00',
    to: '12:00',
    items: [{ resource: 'Harbour' }, { resource: 'Coffee & pastries', quantity: 8 }],
  },
  {
    who: 'Maya Lindqvist',
    title: 'Board prep',
    day: -6,
    from: '13:00',
    to: '15:00',
    items: [{ resource: 'Delta Boardroom' }],
  },
  {
    who: 'Amara Nwosu',
    title: 'Customer visit: Brightwater Foods',
    day: -5,
    from: '08:00',
    to: '14:00',
    items: [{ resource: 'Toyota Corolla Hybrid' }],
  },
  {
    who: 'Omar Haddad',
    title: 'Gripper firmware 1:1',
    day: -4,
    from: '11:00',
    to: '11:30',
    items: [{ resource: 'Cedar' }],
  },
  {
    who: 'Fatima Zahra',
    title: 'Onboarding: new engineers',
    day: -3,
    from: '09:00',
    to: '12:00',
    items: [
      { resource: 'Aurora' },
      { resource: 'Loaner laptops (Windows)', quantity: 3, from: '09:00', to: '18:00' },
    ],
  },
  {
    who: 'Lucas Moreau',
    title: 'Demo for Kestrel Manufacturing',
    day: -2,
    from: '10:00',
    to: '11:30',
    items: [{ resource: 'Juniper' }],
  },
  {
    who: 'Yuki Tanaka',
    title: 'Vision model retro',
    day: -1,
    from: '15:00',
    to: '16:00',
    items: [{ resource: 'Boreal' }],
  },
  // Coming weeks
  {
    who: 'Priya Raman',
    title: 'Weekly engineering sync',
    day: 0,
    from: '09:30',
    to: '10:30',
    items: [{ resource: 'Boreal' }],
  },
  {
    who: 'Tomás Herrera',
    title: 'Interview: robotics engineer',
    day: 0,
    from: '11:00',
    to: '12:00',
    items: [{ resource: 'Cedar' }],
  },
  {
    who: 'Ethan Clarke',
    title: 'Quarterly sales kick-off',
    day: 1,
    from: '09:00',
    to: '12:00',
    items: [
      { resource: 'Harbour' },
      { resource: 'Lunch platter', quantity: 3, from: '12:00', to: '13:00' },
    ],
  },
  {
    who: 'Hannah Kowalski',
    title: 'Site visit: Northgate Logistics',
    day: 1,
    from: '08:00',
    to: '17:00',
    items: [{ resource: 'Skoda Octavia' }],
  },
  {
    who: 'Lena Fischer',
    title: 'Pairing session',
    day: 1,
    from: '14:00',
    to: '16:00',
    items: [{ resource: 'Iris' }],
  },
  {
    who: 'Daniel Okafor',
    title: 'Investor call',
    day: 2,
    from: '16:00',
    to: '17:00',
    items: [{ resource: 'Delta Boardroom' }],
  },
  {
    who: 'Mateo Silva',
    title: 'Product photo shoot',
    day: 2,
    from: '09:00',
    to: '17:00',
    items: [{ resource: 'Loaner laptops (macOS)', quantity: 2 }],
  },
  {
    who: 'Noah Brennan',
    title: 'Fire safety walk-through',
    day: 3,
    from: '08:00',
    to: '09:00',
    items: [{ resource: 'Aurora' }],
  },
  {
    who: 'Lucas Moreau',
    title: 'Robot delivery to Kestrel Manufacturing',
    day: 3,
    from: '07:00',
    to: '19:00',
    items: [{ resource: 'Ford Transit Custom' }],
    notes: 'Two demo arms in crates, loading dock at 07:00',
  },
  {
    who: 'Yuki Tanaka',
    title: 'Design review: pick-and-place v3',
    day: 4,
    from: '13:00',
    to: '15:00',
    items: [{ resource: 'Boreal' }, { resource: 'Coffee & pastries', quantity: 6 }],
  },
  {
    who: 'Chloe Bennett',
    title: 'Trade show planning day',
    day: 5,
    from: '09:00',
    to: '15:00',
    items: [{ resource: 'Harbour' }],
    notes: 'Full-day planning for RoboExpo',
  },
  {
    who: 'Fatima Zahra',
    title: 'All-hands breakfast',
    day: 6,
    from: '08:30',
    to: '09:30',
    items: [{ resource: 'Vegan breakfast', quantity: 18 }],
  },
  {
    who: 'Maya Lindqvist',
    title: 'Leadership offsite prep',
    day: 6,
    from: '10:00',
    to: '12:00',
    items: [{ resource: 'Delta Boardroom' }],
  },
  {
    who: 'Amara Nwosu',
    title: 'Customer workshop: Brightwater Foods',
    day: 7,
    from: '10:00',
    to: '13:00',
    items: [
      { resource: 'Juniper' },
      { resource: 'Lunch platter', quantity: 6, from: '12:00', to: '13:00' },
    ],
  },
  {
    who: 'Ethan Clarke',
    title: 'Roadshow: three customer sites',
    day: 8,
    from: '07:00',
    to: '19:00',
    items: [{ resource: 'Tesla Model Y' }],
  },
  {
    who: 'Omar Haddad',
    title: 'Hardware bring-up',
    day: 9,
    from: '09:00',
    to: '18:00',
    items: [{ resource: 'Loaner laptops (Windows)', quantity: 2 }],
  },
  {
    who: 'Ingrid Solberg',
    title: 'Content calendar review',
    day: 10,
    from: '11:00',
    to: '12:00',
    items: [{ resource: 'Aurora' }],
  },
  {
    who: 'Ben Achterberg',
    title: 'Payroll vendor demo',
    day: 11,
    from: '14:00',
    to: '15:00',
    items: [{ resource: 'Fjord' }],
  },
  {
    who: 'Priya Raman',
    title: 'Quarter planning',
    day: 12,
    from: '09:00',
    to: '12:00',
    items: [{ resource: 'Harbour' }, { resource: 'Coffee & pastries', quantity: 10 }],
  },
];

/** The instant at a wall-clock time in `tz` (two passes settle a time next to a DST change). */
function zoned(date: string, hhmm: string, tz: string): Date {
  const wall = Date.parse(`${date}T${hhmm}:00Z`);
  let guess = wall;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(guess), tz);
    const shownAsUtc = Date.parse(`${p.date}T00:00:00Z`) + p.minutes * 60_000;
    guess = wall - (shownAsUtc - guess);
  }
  return new Date(guess);
}

/** YYYY-MM-DD of the n-th working day (Mon–Fri) after (n ≥ 0) or before (n < 0) `today`. */
function workingDay(today: string, n: number): string {
  const d = new Date(`${today}T12:00:00Z`);
  const step = n >= 0 ? 1 : -1;
  let left = n >= 0 ? n + 1 : -n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + step);
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) left--;
  }
  return d.toISOString().slice(0, 10);
}

async function main() {
  const org = await db.organization.findUnique({ where: { slug: 'demo' } });
  if (!org) throw new Error('No demo organisation. Run `npm run db:seed` first.');
  const orgId = org.id;
  const tz = org.timezone;
  await db.organization.update({ where: { id: orgId }, data: { name: COMPANY } });

  for (const [name, address] of Object.entries(ADDRESSES)) {
    await db.location.update({ where: { orgId_name: { orgId, name } }, data: { address } });
  }
  const locations = Object.fromEntries(
    (await db.location.findMany({ where: { orgId } })).map((l) => [l.name, l.id]),
  );

  const groups: Record<string, string> = {};
  for (const [name, description] of GROUPS) {
    const g = await db.group.upsert({
      where: { orgId_name: { orgId, name } },
      update: {},
      create: { orgId, name, description },
    });
    groups[name] = g.id;
  }

  const users: Record<string, string> = {};
  for (const p of PEOPLE) {
    const groupId = groups[p.group]!;
    const user = await db.user.upsert({
      where: { orgId_email: { orgId, email: emailOf(p.name) } },
      update: {},
      create: {
        orgId,
        email: emailOf(p.name),
        displayName: p.name,
        // users_active_has_subject: only someone who has signed in is active.
        status: 'invited',
        primaryGroupId: groupId,
      },
    });
    users[p.name] = user.id;
    await db.userRole.createMany({
      data: (p.roles ?? ['employee']).map((role) => ({ orgId, userId: user.id, role })),
      skipDuplicates: true,
    });
    await db.groupMember.createMany({
      data: [{ orgId, groupId, userId: user.id }],
      skipDuplicates: true,
    });
  }

  const types: Record<string, { id: string; schema: AttributeSchema }> = Object.fromEntries(
    (await db.resourceType.findMany({ where: { orgId } })).map((t) => [
      t.key,
      { id: t.id, schema: AttributeSchema.parse(t.attributeSchema) },
    ]),
  );
  for (const r of RESOURCES) {
    const type = types[r.type];
    if (!type) throw new Error(`Resource type "${r.type}" is missing. Run \`npm run db:seed\`.`);
    const issues = validateAttributes(type.schema, r.attributes);
    if (issues.length > 0)
      throw new Error(`Resource "${r.name}" is invalid: ${JSON.stringify(issues)}`);
    await db.resource.upsert({
      where: { orgId_name: { orgId, name: r.name } },
      update: {},
      create: {
        orgId,
        resourceTypeId: type.id,
        locationId: locations[r.location]!,
        name: r.name,
        description: r.description,
        attributes: r.attributes,
        capacity: r.capacity ?? null,
        quantity: r.quantity ?? 1,
        priceModel: r.priceModel ?? 'free',
        unitPriceMinor: BigInt(r.unitPriceMinor ?? 0),
      },
    });
  }
  await db.accessGrant.createMany({
    data: Object.entries(GRANTS).flatMap(([group, keys]) =>
      keys.map((key) => ({ orgId, groupId: groups[group]!, resourceTypeId: types[key]!.id })),
    ),
    skipDuplicates: true,
  });

  // Budgets: last period (for past bookings), this one and the next two. One allocation each.
  const today = localParts(new Date(), tz).date;
  const earliest = zoned(workingDay(today, Math.min(...BOOKINGS.map((b) => b.day))), '00:00', tz);
  let period = periodContaining(earliest, tz, org.budgetPeriod);
  const lastStart = periodContaining(new Date(), tz, org.budgetPeriod).start;
  let futurePeriods = 0;
  while (futurePeriods < 3) {
    if (period.start >= lastStart) futurePeriods++;
    for (const [name, groupId] of Object.entries(groups)) {
      const periodStart = new Date(`${period.start}T00:00:00Z`);
      const budget = await db.budget.upsert({
        where: { orgId_groupId_periodStart: { orgId, groupId, periodStart } },
        update: {},
        create: { orgId, groupId, periodStart, periodEnd: new Date(`${period.end}T00:00:00Z`) },
      });
      const allocated = await db.budgetLedgerEntry.count({
        where: { orgId, budgetId: budget.id, kind: 'allocation' },
      });
      if (allocated === 0) {
        await db.budgetLedgerEntry.create({
          data: {
            orgId,
            budgetId: budget.id,
            kind: 'allocation',
            amountMinor: BUDGETS[name]!,
            actorKind: 'system',
            memo: 'Demo allocation',
          },
        });
      }
    }
    period = periodStartingOn(period.end, org.budgetPeriod)!;
  }

  // Bookings, through the same services the API uses.
  let now = new Date();
  const clock: Clock = { now: () => now };
  const realClock: Clock = { now: () => new Date() };
  const identity = createIdentityModule(db, createMockEmailSender(logger));
  const policy = createPolicyModule(db);
  const catalog = createCatalogModule(db, policy.service);
  const notifications = createNotificationsModule(db, realClock);
  const outbox = createOutbox(db, { ...notifications.service.handlers }, realClock, logger);
  const approvals = createApprovalsModule(db);
  const budget = createBudgetModule({ db, clock, groupsOf: identity.service.groupsOf });
  const booking = createBookingModule({
    db,
    clock,
    catalog: catalog.service,
    policy: policy.service,
    approvals: approvals.service,
    budget: budget.service,
    adminIds: identity.service.activeAdminIds,
    contextFor: identity.service.contextFor,
    afterCommit: () => {},
  });
  const resources = Object.fromEntries(
    (await db.resource.findMany({ where: { orgId } })).map((r) => [r.name, r.id]),
  );

  const tally = { created: 0, alreadyThere: 0, failed: 0, byStatus: {} as Record<string, number> };
  for (const b of BOOKINGS) {
    const userId = users[b.who]!;
    if (
      await db.bookingRequest.findFirst({ where: { orgId, requesterId: userId, title: b.title } })
    ) {
      tally.alreadyThere++;
      continue;
    }
    const date = workingDay(today, b.day);
    const startsAt = zoned(date, b.from, tz);
    // A past booking is made "three days before" it, so lead-time rules see a normal request.
    now =
      startsAt.getTime() < Date.now()
        ? new Date(startsAt.getTime() - 3 * 24 * 3600_000)
        : new Date();
    const me = await db.user.findUniqueOrThrow({
      where: { id: userId },
      include: { roles: true, memberships: true },
    });
    const ctx: RequestContext = {
      orgId,
      userId,
      roles: me.roles.map((r) => r.role),
      groupIds: me.memberships.map((m) => m.groupId),
      requestId: randomUUID(),
      actor: 'user',
    };
    const body = {
      title: b.title,
      notes: b.notes ?? '',
      items: b.items.map((it) => {
        const resourceId = resources[it.resource];
        if (!resourceId) throw new Error(`Unknown resource "${it.resource}" in "${b.title}"`);
        return {
          resourceId,
          startsAt: zoned(date, it.from ?? b.from, tz).toISOString(),
          endsAt: zoned(date, it.to ?? b.to, tz).toISOString(),
          quantity: it.quantity ?? 1,
        };
      }),
    };
    try {
      const res = await booking.service.create(ctx, body, randomUUID());
      if (res.status >= 300) throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.body)}`);
      tally.created++;
      const items = await db.bookingItem.findMany({
        where: { orgId, request: { requesterId: userId, title: b.title } },
      });
      for (const i of items) tally.byStatus[i.status] = (tally.byStatus[i.status] ?? 0) + 1;
    } catch (err) {
      tally.failed++;
      const e = err as { code?: string; message?: string; details?: unknown };
      console.warn(
        `Skipped "${b.title}" (${date}): ${e.code ?? ''} ${e.message ?? err}`,
        e.details ?? '',
      );
    }
  }
  const delivered = await outbox.drain(1000);

  console.log(`Seeded ${COMPANY}:`, {
    users: await db.user.count({ where: { orgId } }),
    groups: await db.group.count({ where: { orgId } }),
    resources: await db.resource.count({ where: { orgId } }),
    budgets: await db.budget.count({ where: { orgId } }),
    bookings: tally,
    notificationsDelivered: delivered,
  });
  if (tally.failed > 0) process.exitCode = 1;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
