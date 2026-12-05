import pg from 'pg';
import { createDb } from '../../src/platform/db';
import { testDatabaseUrls } from './env';

const urls = testDatabaseUrls();

/** Connects as the restricted app role, exactly like the running API. */
export const db = createDb(urls.app);

/** Owner connection, used only for cleanup and for asserting what the app role may not do. */
export const ownerPool = new pg.Pool({ connectionString: urls.owner, max: 2 });
export const appPool = new pg.Pool({ connectionString: urls.app, max: 2 });

export async function resetData() {
  await ownerPool.query(
    `TRUNCATE organizations, users, user_roles, groups, group_members, locations, resource_types,
       resources, access_grants, audit_log, booking_rules, booking_requests, booking_items,
       external_busy_blocks, idempotency_keys, notifications, outbox_events, approval_rules,
       approval_tasks, budgets, budget_ledger, assistant_conversations,
       assistant_proposals, assistant_messages RESTART IDENTITY CASCADE`,
  );
}

export async function closeDb() {
  await db.$disconnect();
  await ownerPool.end();
  await appPool.end();
}
