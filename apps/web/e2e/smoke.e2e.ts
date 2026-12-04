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
