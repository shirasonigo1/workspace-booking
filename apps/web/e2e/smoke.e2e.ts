import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { importJWK, SignJWT, type JWK } from 'jose';

// TASKS T2.10: sign in → book room + laptops + catering in one request → see it in Upcoming → cancel.
const { privateJwk } = JSON.parse(
  readFileSync(path.join(import.meta.dirname, '.auth/keys.json'), 'utf8'),
) as {
  privateJwk: JWK & { kid: string };
};

/** Seeded people (apps/api/scripts/e2e-db.ts + prisma/seed.ts); linked by email on first sign-in. */
const ADMIN = { sub: 'e2e-admin', email: 'e2e-admin@example.test' };
const EMPLOYEE = { sub: 'e2e-employee', email: 'employee@example.com' };

async function signIn(page: Page, who = ADMIN) {
  const key = await importJWK(privateJwk, 'ES256');
  // Must match E2E_ISSUER / E2E_AUDIENCE in apps/api/src/platform/auth.ts.
  const token = await new SignJWT({ email: who.email })
    .setProtectedHeader({ alg: 'ES256', kid: privateJwk.kid })
    .setSubject(who.sub)
    .setIssuer('urn:wb:e2e')
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('30m')
    .sign(key);
  await page.addInitScript((t) => localStorage.setItem('wb.e2e.token', t), token);
  return token;
}

/** A weekday at least 3 days ahead in London: inside room hours and catering lead times (seed rules). */
function bookingDate(): string {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/London',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
  });
  for (let d = 3; ; d++) {
    const parts = Object.fromEntries(
      fmt.formatToParts(new Date(Date.now() + d * 86_400_000)).map((p) => [p.type, p.value]),
    );
    if (parts.weekday !== 'Sat' && parts.weekday !== 'Sun')
      return `${parts.year}-${parts.month}-${parts.day}`;
  }
}

async function addItem(page: Page, name: string, start: string, end: string, quantity?: number) {
  await page.goto('/book');
  await page.getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByLabel('Date').fill(bookingDate());
  await page.locator('#b-start').fill(start);
  await page.locator('#b-end').fill(end);
  if (quantity) await page.locator('#b-qty').fill(String(quantity));
  await page.getByRole('button', { name: 'Add to booking' }).click();
  await expect(page.getByRole('status')).toContainText(`Added ${name}`);
}

test('book a room with laptops and catering, see it in Upcoming, cancel it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);

  await addItem(page, 'Aurora', '10:00', '11:00');
  await addItem(page, 'Loaner laptops (Windows)', '10:00', '11:00', 2);
  await addItem(page, 'Coffee & pastries', '10:00', '10:30', 4);

  await page.goto('/book/draft');
  await page.getByLabel('Title').fill('Smoke test meeting');
  const items = page.getByRole('list', { name: 'Items' }).getByRole('listitem');
  await expect(items).toHaveCount(3);
  await expect(items.getByText('Available', { exact: true })).toHaveCount(3);
  await expect(page.getByText('€36.00').first()).toBeVisible(); // 4 × €9.00 coffee; room and laptops are free
  const confirm = page.getByRole('button', { name: 'Confirm booking' });
  await expect(confirm).toBeEnabled();
  await confirm.click();

  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Booked.')).toBeVisible();
  await expect(page.getByText('Confirmed', { exact: true })).toHaveCount(3);
  const bookingUrl = page.url();

  await page.goto('/bookings');
  await expect(page.getByRole('tab', { name: 'Upcoming', selected: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Smoke test meeting' })).toBeVisible();

  await page.goto(bookingUrl);
  await page.getByRole('button', { name: 'Cancel the whole booking' }).click();
  await page.getByRole('button', { name: 'Yes, cancel everything' }).click();
  await expect(page.getByText('Cancelled', { exact: true })).toHaveCount(3);
  await expect(page.getByRole('button', { name: 'Cancel the whole booking' })).toHaveCount(0);

  expect(errors).toEqual([]);
});

// TASKS T3.8: an order over the approval threshold waits; an org admin approves it; the requester sees it.
test('a large catering order waits for approval, the admin approves it', async ({ browser }) => {
  const errors: string[] = [];
  const employee = await browser.newPage();
  employee.on('pageerror', (e) => errors.push(e.message));
  await signIn(employee, EMPLOYEE);

  await addItem(employee, 'Lunch platter', '12:00', '13:00', 5); // 5 × €25 > the seeded €100 rule
  await employee.goto('/book/draft');
  await employee.getByLabel('Title').fill('Team lunch');
  await expect(employee.getByText('Needs approval', { exact: true })).toBeVisible();
  await expect(employee.getByText('Costs more than €100.00')).toBeVisible();
  // M4: the draft says what it does to the paying group's budget (seeded €2,000 a month).
  await expect(
    employee.getByText(/^Engineering, .* available, this uses .*125\.00, leaving/),
  ).toBeVisible();
  await employee.getByRole('button', { name: 'Book and send for approval' }).click();
  await expect(employee).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(employee.getByText(/One item waits for an administrator/)).toBeVisible();
  await expect(employee.getByText('Pending approval', { exact: true })).toBeVisible();
  const bookingUrl = employee.url();

  const admin = await browser.newPage();
  admin.on('pageerror', (e) => errors.push(e.message));
  await signIn(admin);
  await admin.goto('/approvals');
  const card = admin.getByRole('listitem').filter({ hasText: 'Demo Employee: Lunch platter' });
  await expect(card).toBeVisible();
  await expect(
    card.getByText(/Engineering budget, .* available with this request counted/),
  ).toBeVisible();
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect(admin.getByText('Nothing is waiting for approval.')).toBeVisible();
  await admin.getByRole('button', { name: 'Decided' }).click();
  await expect(admin.getByText('Approved by Admin')).toBeVisible();

  await employee.goto(bookingUrl);
  await expect(employee.getByText('Confirmed', { exact: true })).toBeVisible();
  await expect(employee.getByText('Approved by Admin')).toBeVisible();
  await expect(employee.getByText('Paid from the Engineering budget')).toBeVisible();
  await employee.goto('/budgets');
  await expect(employee.getByRole('heading', { name: /^Budgets · / })).toBeVisible();
  await expect(employee.getByRole('heading', { name: 'Engineering' })).toBeVisible();
  await expect(employee.getByText('Spent', { exact: true })).toBeVisible();
  await employee.goto(bookingUrl);

  // Tidy up so reruns against the same data stay independent.
  await employee.getByRole('button', { name: 'Cancel this item' }).click();
  await employee.getByRole('button', { name: 'Yes, cancel it' }).click();
  await expect(employee.getByText('Cancelled', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

/** An instant for a London wall-clock time on a date (the seeded rooms are in London). */
function london(date: string, hhmm: string): string {
  const guess = new Date(`${date}T${hhmm}:00Z`);
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(guess),
  );
  return new Date(guess.getTime() - (h - Number(hhmm.slice(0, 2))) * 3_600_000).toISOString();
}

// TASKS T5.7: the assistant's screens. The model's replies are scripted at the network edge, so
// no OpenAI call is made; the preview and the booking that Confirm makes are the real API's.
test('assistant: ask, answer a quick reply, confirm the proposal, use the drawer', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const token = await signIn(page);
  const auth = { authorization: `Bearer ${token}` };

  await page.goto('/book');
  const href = await page.getByRole('link', { name: 'Aurora', exact: true }).getAttribute('href');
  const auroraId = href!.split('/').pop()!;
  const date = bookingDate();
  const draft = {
    title: 'Assistant e2e',
    notes: '',
    budgetGroupId: null,
    items: [
      {
        resourceId: auroraId,
        startsAt: london(date, '10:00'),
        endsAt: london(date, '11:00'),
        quantity: 1,
      },
    ],
  };
  const preview = await (
    await page.request.post('/api/v1/booking-requests/preview', {
      headers: auth,
      data: { title: draft.title, notes: '', items: draft.items },
    })
  ).json();

  // ---- the scripted assistant
  const convId = crypto.randomUUID();
  const now = new Date().toISOString();
  const summary = { id: convId, title: '', createdAt: now, lastActivityAt: now };
  const proposal = {
    id: crypto.randomUUID(),
    conversationId: convId,
    kind: 'create',
    status: 'open',
    createdAt: now,
    expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    draft,
    change: null,
    preview,
    resultRequestId: null as string | null,
  };
  const stored: unknown[] = [];
  const sent: { text: string; clientContext?: { timezone?: string; page?: unknown } }[] = [];
  const replies: unknown[][] = [
    [
      { type: 'text', markdown: 'Aurora seats 6 and is free then.' },
      {
        type: 'clarification',
        question: 'How long do you need it?',
        options: [
          { label: '1 hour', value: '60' },
          { label: '2 hours', value: '120' },
        ],
        field: 'duration',
      },
    ],
    [
      { type: 'text', markdown: "I've prepared **Aurora**. Nothing is booked until you confirm." },
      { type: 'booking_proposal', proposal },
    ],
    [
      {
        type: 'text',
        markdown: 'See [my bookings](/bookings) or [this site](https://evil.example/phish).',
      },
    ],
  ];
  await page.route('**/api/v1/assistant/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace('/api/v1', '');
    if (req.method() === 'POST' && path === '/assistant/conversations') {
      return route.fulfill({ status: 201, json: summary });
    }
    if (req.method() === 'GET' && path === `/assistant/conversations/${convId}`) {
      return route.fulfill({ json: { ...summary, messages: stored } });
    }
    if (req.method() === 'POST' && path === `/assistant/conversations/${convId}/messages`) {
      const body = req.postDataJSON() as (typeof sent)[number];
      sent.push(body);
      const blocks = replies.shift();
      if (!blocks) {
        return route.fulfill({
          status: 429,
          json: {
            error: {
              code: 'RATE_LIMITED',
              message: 'Too many',
              details: { retryAfterSeconds: 540 },
            },
          },
        });
      }
      const id = crypto.randomUUID();
      const at = new Date().toISOString();
      stored.push(
        { id: crypto.randomUUID(), role: 'user', createdAt: at, text: body.text, blocks: null },
        { id, role: 'assistant', createdAt: at, text: null, blocks },
      );
      return route.fulfill({ json: { message: { id, blocks } } });
    }
    if (req.method() === 'POST' && path === `/assistant/proposals/${proposal.id}/confirm`) {
      // What the server does on confirm: book the draft with the user's own key.
      const res = await route.fetch({
        url: new URL('/api/v1/booking-requests', req.url()).toString(),
        method: 'POST',
        headers: { ...req.headers(), 'content-type': 'application/json' },
        postData: JSON.stringify({ title: draft.title, notes: '', items: draft.items }),
      });
      const booked = await res.json();
      if (res.ok()) Object.assign(proposal, { status: 'confirmed', resultRequestId: booked.id });
      return route.fulfill({ status: res.status(), json: booked });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: path } } });
  });

  // ---- Home: ask, answer with a quick reply, confirm
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /what do you need\?/ })).toBeVisible();
  const box = page.getByLabel('Message the assistant');
  await expect(box).toBeFocused();
  await box.fill('A room for 6 at 10');
  await box.press('Enter');
  await expect(page.getByText('Aurora seats 6 and is free then.')).toBeVisible();
  expect(sent[0]).toEqual({
    text: 'A room for 6 at 10',
    clientContext: { timezone: expect.any(String) },
  });

  await page
    .getByRole('group', { name: 'Quick replies' })
    .getByRole('button', { name: '1 hour' })
    .click();
  const card = page.getByLabel('Booking proposal');
  await expect(card).toBeVisible();
  expect(sent[1]!.text).toBe('1 hour');
  // Chips belong to the latest reply only.
  await expect(page.getByRole('group', { name: 'Quick replies' })).toHaveCount(0);
  await expect(card.getByText('Not booked yet')).toBeVisible();
  await expect(card.getByText('Aurora', { exact: true })).toBeVisible();
  await expect(card.getByText('Available', { exact: true })).toBeVisible();
  await expect(card.getByText(/10:00–11:00/)).toBeVisible();

  await card.getByRole('button', { name: 'Confirm', exact: true }).click();
  await expect(card.getByText('Booked', { exact: true })).toBeVisible();
  await expect(card.getByText('Confirmed', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Confirm', exact: true })).toHaveCount(0);
  // The preview was from before booking; it is not shown as current once booked.
  await expect(card.getByText('Available', { exact: true })).toHaveCount(0);
  await card.getByRole('link', { name: 'View the booking' }).click();
  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]{36}$/);
  await expect(page.getByText('Assistant e2e').first()).toBeVisible();
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();

  // ---- Drawer on a resource page: history reloads, the page goes as context, links are safe
  await page.goto(`/book/${auroraId}`);
  await page.getByRole('button', { name: 'Assistant' }).click();
  const drawer = page.getByRole('complementary', { name: 'Assistant' });
  await expect(drawer.getByText('Aurora seats 6 and is free then.')).toBeVisible();
  await expect(
    drawer.getByLabel('Booking proposal').getByText('Booked', { exact: true }),
  ).toBeVisible();
  await drawer.getByLabel('Message the assistant').fill('what about this one?');
  await drawer.getByRole('button', { name: 'Send' }).click();
  await expect(drawer.getByRole('link', { name: 'my bookings' })).toBeVisible();
  await expect(drawer.getByRole('link', { name: 'this site' })).toHaveCount(0);
  await expect(drawer.getByText('this site')).toBeVisible();
  expect(sent[2]!.clientContext?.page).toEqual({ kind: 'resource', id: auroraId });

  // ---- A refused message keeps its text and says when to try again
  await drawer.getByLabel('Message the assistant').fill('one more');
  await drawer.getByLabel('Message the assistant').press('Enter');
  await expect(drawer.getByRole('alert')).toContainText('Try again in 9 minutes');
  await expect(drawer.getByLabel('Message the assistant')).toHaveValue('one more');

  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  expect(errors).toEqual([]);
});
