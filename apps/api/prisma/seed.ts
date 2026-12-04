/**
 * Idempotent demo data. Safe to run repeatedly: existing rows are left as they are (admins' edits
 * survive), missing ones are added.
 *  - one organisation (D24), two groups, the admin from SEED_ADMIN_EMAIL, two invited demo users
 *  - a catalog with one resource type per booking mode, two locations and access grants (T1.10)
 *  - €2,000 for each group in this budget period and the next two (no budget means €0, ADR-0018)
 */
import { AttributeSchema, validateAttributes, type AttributeValues } from '@wb/shared';
import { periodContaining, periodStartingOn } from '../src/modules/budget/rules';
import { createDb } from '../src/platform/db';
import type { BookingMode, PriceModel, Role } from '../src/generated/prisma/client';

const adminEmail = process.env.SEED_ADMIN_EMAIL?.trim();
const databaseUrl = process.env.DATABASE_URL;
if (!adminEmail || !databaseUrl) {
  console.error('Seed needs DATABASE_URL and SEED_ADMIN_EMAIL (see docs/ENVIRONMENT.md).');
  process.exit(1);
}

const db = createDb(databaseUrl);

interface TypeSeed {
  key: string;
  name: string;
  bookingMode: BookingMode;
  attributeSchema: AttributeSchema;
}

const TYPES: TypeSeed[] = [
  {
    key: 'meeting_room',
    name: 'Meeting room',
    bookingMode: 'exclusive',
    attributeSchema: [
      { key: 'floor', label: 'Floor', type: 'number', required: true },
      { key: 'has_screen', label: 'Screen', type: 'boolean', required: false },
      { key: 'video_conferencing', label: 'Video conferencing', type: 'boolean', required: false },
    ],
  },
  {
    key: 'car',
    name: 'Company car',
    bookingMode: 'exclusive',
    attributeSchema: [
      { key: 'seats', label: 'Seats', type: 'number', required: true },
      {
        key: 'fuel',
        label: 'Fuel',
        type: 'select',
        required: true,
        options: ['petrol', 'hybrid', 'electric'],
      },
      { key: 'plate', label: 'Licence plate', type: 'text', required: true },
    ],
  },
  {
    key: 'laptop',
    name: 'Loaner laptop',
    bookingMode: 'pooled',
    attributeSchema: [
      {
        key: 'os',
        label: 'Operating system',
        type: 'select',
        required: true,
        options: ['windows', 'macos'],
      },
    ],
  },
  {
    key: 'catering',
    name: 'Catering',
    bookingMode: 'order',
    attributeSchema: [
      { key: 'lead_time_hours', label: 'Order lead time (hours)', type: 'number', required: true },
      {
        key: 'dietary',
        label: 'Dietary',
        type: 'select',
        required: true,
        options: ['standard', 'vegetarian', 'vegan'],
      },
    ],
  },
];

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

const RESOURCES: ResourceSeed[] = [
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Aurora',
    description: 'Small room by the kitchen',
    capacity: 6,
    attributes: { floor: 2, has_screen: true },
  },
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Boreal',
    description: 'Team room',
    capacity: 10,
    attributes: { floor: 2, has_screen: true, video_conferencing: true },
  },
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Cedar',
    description: 'Quiet room for 1:1s',
    capacity: 4,
    attributes: { floor: 3 },
  },
  {
    type: 'meeting_room',
    location: 'Head Office',
    name: 'Delta Boardroom',
    description: 'Boardroom with VC',
    capacity: 16,
    attributes: { floor: 5, has_screen: true, video_conferencing: true },
  },
  {
    type: 'meeting_room',
    location: 'Branch Office',
    name: 'Elm',
    description: 'Main meeting room',
    capacity: 8,
    attributes: { floor: 1, has_screen: true },
  },
  {
    type: 'meeting_room',
    location: 'Branch Office',
    name: 'Fjord',
    description: 'Phone-booth style room',
    capacity: 4,
    attributes: { floor: 1 },
  },
  {
    type: 'car',
    location: 'Head Office',
    name: 'Toyota Corolla Hybrid',
    description: 'Parking level -1, bay 12',
    priceModel: 'per_hour',
    unitPriceMinor: 1500,
    attributes: { seats: 5, fuel: 'hybrid', plate: 'DEMO-101' },
  },
  {
    type: 'car',
    location: 'Head Office',
    name: 'Skoda Octavia',
    description: 'Parking level -1, bay 13',
    priceModel: 'per_hour',
    unitPriceMinor: 1200,
    attributes: { seats: 5, fuel: 'petrol', plate: 'DEMO-102' },
  },
  {
    type: 'car',
    location: 'Branch Office',
    name: 'Hyundai Ioniq 5',
    description: 'Charging bay at the branch',
    priceModel: 'per_hour',
    unitPriceMinor: 1800,
    attributes: { seats: 5, fuel: 'electric', plate: 'DEMO-103' },
  },
  {
    type: 'laptop',
    location: 'Head Office',
    name: 'Loaner laptops (Windows)',
    description: 'Collect from IT desk',
    quantity: 10,
    attributes: { os: 'windows' },
  },
  {
    type: 'catering',
    location: 'Head Office',
    name: 'Coffee & pastries',
    description: 'Per person',
    priceModel: 'per_unit',
    unitPriceMinor: 900,
    attributes: { lead_time_hours: 24, dietary: 'vegetarian' },
  },
  {
    type: 'catering',
    location: 'Head Office',
    name: 'Lunch platter',
    description: 'Per person',
    priceModel: 'per_unit',
    unitPriceMinor: 2500,
    attributes: { lead_time_hours: 48, dietary: 'standard' },
  },
];

/** Engineering books rooms, laptops and catering; Facilities books rooms and cars. */
const GRANTS: Record<string, string[]> = {
  Engineering: ['meeting_room', 'laptop', 'catering'],
  Facilities: ['meeting_room', 'car'],
};

async function main(adminEmail: string) {
  const org = await db.organization.upsert({
    where: { slug: 'demo' },
    update: {},
    create: {
      name: 'Demo Organisation',
      slug: 'demo',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      currency: 'EUR',
    },
  });
  const orgId = org.id;

  const groups: Record<string, string> = {};
  for (const [name, description] of [
    ['Engineering', 'Product and engineering team'],
    ['Facilities', 'Facilities and resource administrators'],
  ] as const) {
    const g = await db.group.upsert({
      where: { orgId_name: { orgId, name } },
      update: {},
      create: { orgId, name, description },
    });
    groups[name] = g.id;
  }

  const people: { email: string; displayName: string; roles: Role[]; group: string }[] = [
    {
      email: adminEmail,
      displayName: 'Admin',
      roles: ['employee', 'org_admin'],
      group: 'Engineering',
    },
    {
      email: 'facilities@example.com',
      displayName: 'Demo Facilities',
      roles: ['employee', 'resource_admin'],
      group: 'Facilities',
    },
    {
      email: 'employee@example.com',
      displayName: 'Demo Employee',
      roles: ['employee'],
      group: 'Engineering',
    },
  ];
  for (const p of people) {
    const groupId = groups[p.group]!;
    const user = await db.user.upsert({
      where: { orgId_email: { orgId, email: p.email } },
      update: {},
      create: {
        orgId,
        email: p.email,
        displayName: p.displayName,
        status: 'invited',
        primaryGroupId: groupId,
      },
    });
    await db.userRole.createMany({
      data: p.roles.map((role) => ({ orgId, userId: user.id, role })),
      skipDuplicates: true,
    });
    await db.groupMember.createMany({
      data: [{ orgId, groupId, userId: user.id }],
      skipDuplicates: true,
    });
  }

  const locations: Record<string, string> = {};
  for (const [name, address] of [
    ['Head Office', '1 Demo Street'],
    ['Branch Office', '22 Example Road'],
  ] as const) {
    const l = await db.location.upsert({
      where: { orgId_name: { orgId, name } },
      update: {},
      create: { orgId, name, address, timezone: org.timezone },
    });
    locations[name] = l.id;
  }

  const types: Record<string, { id: string; schema: AttributeSchema }> = {};
  for (const t of TYPES) {
    const row = await db.resourceType.upsert({
      where: { orgId_key: { orgId, key: t.key } },
      update: {},
      create: {
        orgId,
        key: t.key,
        name: t.name,
        bookingMode: t.bookingMode,
        attributeSchema: t.attributeSchema,
      },
    });
    types[t.key] = { id: row.id, schema: AttributeSchema.parse(row.attributeSchema) };
  }

  for (const r of RESOURCES) {
    const type = types[r.type]!;
    const issues = validateAttributes(type.schema, r.attributes);
    if (issues.length > 0)
      throw new Error(`Seed resource "${r.name}" is invalid: ${JSON.stringify(issues)}`);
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

  // Hard booking rules (T2.2). Most specific scope wins per field.
  const weekdays = { open: '07:00', close: '21:00' };
  const resourceId = async (name: string) =>
    (await db.resource.findUniqueOrThrow({ where: { orgId_name: { orgId, name } } })).id;
  const rules = [
    {
      name: 'Meeting rooms: office hours, up to 8 h, 30 days ahead',
      resourceTypeId: types.meeting_room!.id,
      maxDurationMin: 480,
      maxLeadDays: 30,
      openingHours: { mon: weekdays, tue: weekdays, wed: weekdays, thu: weekdays, fri: weekdays },
    },
    {
      name: 'Cars: up to 3 days',
      resourceTypeId: types.car!.id,
      maxDurationMin: 3 * 24 * 60,
      maxActivePerUser: 2,
    },
    {
      name: 'Coffee & pastries: order 24 h ahead',
      resourceId: await resourceId('Coffee & pastries'),
      minLeadMinutes: 24 * 60,
    },
    {
      name: 'Lunch platter: order 48 h ahead',
      resourceId: await resourceId('Lunch platter'),
      minLeadMinutes: 48 * 60,
    },
  ];
  for (const { name, ...rule } of rules) {
    await db.bookingRule.upsert({
      where: { orgId_name: { orgId, name } },
      update: {},
      create: { orgId, name, ...rule },
    });
  }

  // M3 (ADR-0017): a soft rule and an approval rule, so the approval flow can be demonstrated.
  await db.bookingRule.upsert({
    where: { orgId_name: { orgId, name: 'Meeting rooms over 4 h: ask approval' } },
    update: {},
    create: {
      orgId,
      name: 'Meeting rooms over 4 h: ask approval',
      resourceTypeId: types.meeting_room!.id,
      maxDurationMin: 240,
      enforcement: 'soft',
    },
  });
  await db.approvalRule.upsert({
    where: { orgId_name: { orgId, name: 'Catering over €100' } },
    update: {},
    create: {
      orgId,
      name: 'Catering over €100',
      resourceTypeId: types.catering!.id,
      trigger: 'cost_over',
      thresholdMinor: 10_000n,
    },
  });

  // Budgets: an allocation once per group and period; existing ones (and their spending) stay.
  let period = periodContaining(new Date(), org.timezone, org.budgetPeriod);
  for (let n = 0; n < 3; n++) {
    for (const groupId of Object.values(groups)) {
      const budget = await db.budget.upsert({
        where: {
          orgId_groupId_periodStart: {
            orgId,
            groupId,
            periodStart: new Date(`${period.start}T00:00:00Z`),
          },
        },
        update: {},
        create: {
          orgId,
          groupId,
          periodStart: new Date(`${period.start}T00:00:00Z`),
          periodEnd: new Date(`${period.end}T00:00:00Z`),
        },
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
            amountMinor: 200_000n,
            actorKind: 'system',
            memo: 'Demo allocation',
          },
        });
      }
    }
    period = periodStartingOn(period.end, org.budgetPeriod)!;
  }

  console.log('Seeded demo organisation:', {
    users: await db.user.count({ where: { orgId } }),
    groups: await db.group.count({ where: { orgId } }),
    locations: await db.location.count({ where: { orgId } }),
    resourceTypes: await db.resourceType.count({ where: { orgId } }),
    resources: await db.resource.count({ where: { orgId } }),
    accessGrants: await db.accessGrant.count({ where: { orgId } }),
    bookingRules: await db.bookingRule.count({ where: { orgId } }),
    approvalRules: await db.approvalRule.count({ where: { orgId } }),
    budgets: await db.budget.count({ where: { orgId } }),
  });
}

main(adminEmail)
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
