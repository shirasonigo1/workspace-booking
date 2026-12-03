# REST API — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03
Base path: `/api/v1`. All request and response bodies are defined as Zod schemas in `packages/shared/src/api/*`. This document is the human summary; **the schemas are the contract**.

## 1. Conventions

| Topic | Rule |
|---|---|
| Auth | `Authorization: Bearer <Supabase access token>` on every endpoint except health and provider webhooks. |
| Tenant | Comes from the authenticated user. It's never in the URL or body. |
| IDs | UUID strings. |
| Time | ISO 8601 with offset in requests (`2026-12-04T10:00:00+02:00`). Responses are UTC `Z` plus the resource `timezone` field for display. |
| Money | `{ "amountMinor": 4500, "currency": "EUR" }` |
| Pagination | Cursor based: `?limit=50&cursor=…` → `{ items: [...], nextCursor: string \| null }` |
| Idempotency | `Idempotency-Key` header **required** on `POST /booking-requests`, `/assistant/proposals/:id/confirm`, `/approvals/:id/*` and `/budgets/:id/top-ups`. A replay with the same key and body returns the original response. The same key with a different body returns `409 IDEMPOTENCY_MISMATCH`. |
| Concurrency | Mutable resources return `version`. PATCH requires `ifVersion`. A stale version returns `409 VERSION_CONFLICT`. |
| Errors | `{ "error": { "code": "BOOKING_CONFLICT", "message": "…", "details": { … }, "requestId": "…" } }` |

### Error codes

| HTTP | code | When |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Zod parse failed (`details.issues`) |
| 401 | `UNAUTHENTICATED` | Missing, invalid or expired token |
| 403 | `FORBIDDEN` | Role or grant missing |
| 404 | `NOT_FOUND` | Missing **or in another organisation** (never 403, to avoid leaking existence) |
| 409 | `BOOKING_CONFLICT` | Overlap, pooled capacity exceeded, or external busy block (`details.conflicts[]` per item) |
| 409 | `VERSION_CONFLICT`, `IDEMPOTENCY_MISMATCH`, `INVALID_STATE` | |
| 422 | `POLICY_DENIED` | Hard rule or no access (`details.items[].reasons[]`) |
| 429 | `RATE_LIMITED` | Mainly assistant endpoints |
| 500 | `INTERNAL` | |

`PolicyReason` = `{ code: 'NO_ACCESS' | 'LEAD_TIME' | 'MAX_DURATION' | 'OUTSIDE_HOURS' | 'MAX_ACTIVE' | 'OVER_BUDGET' | 'COST_OVER_THRESHOLD' | …, message, ruleId?, params }`. The UI and the assistant both render reasons from this structure. Neither invents its own explanations.

## 2. Session and profile

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/me` | any | User, organisation (timezone, currency), roles, groups, `primaryGroupId` |
| GET | `/me/budgets` | any | Budgets of the user's groups for the current period with balances |
| GET | `/notifications` | any | Paginated, `?unread=true` |
| POST | `/notifications/:id/read` | any | |
| POST | `/notifications/read-all` | any | |

## 3. Catalog and availability (employee)

| Method | Path | Description |
|---|---|---|
| GET | `/locations` | Locations that have at least one resource the user can book |
| GET | `/resource-types` | Types with `bookingMode` and `attributeSchema` |
| GET | `/resources` | `?typeId&locationId&minCapacity&q&attr.<key>=<value>` → bookable resources only (D21), max 200, sorted by name. `attr.*` needs `typeId`; values are typed by that type's schema (unknown key, bad number or boolean → 400). A boolean `false` also matches resources where the field is unset. |
| GET | `/resources/:id` | Detail, including price and applicable rules summary |
| GET | `/resources/:id/availability` | `?from&to` → `{ busy: [{start,end,kind:'booking'\|'external'\|'closed'}], freeQuantity? }`, max 31-day window |
| POST | `/availability/search` | `{ typeId, locationId?, start, end, quantity?, minCapacity?, attributes? }` → resources free for the whole interval, sorted by fit. Optional `alternatives: true` returns nearby times / similar resources. |

## 4. Bookings

| Method | Path | Description |
|---|---|---|
| POST | `/booking-requests/preview` | Body = `BookingDraft`. Returns per-item `{ available, conflicts[], policy: {outcome, reasons[], approvals[]}, price }` plus `budgetImpact`. Read-only. |
| POST | `/booking-requests` | Body = `BookingDraft`. Creates request and items atomically (D5). `201` → `BookingRequest`. Errors: 409 / 422 as above. With `override: true` (**org_admin only**, D2) overlapping bookings are bumped instead of returning 409. The response lists `bumpedItemIds`. Non-admins get 403. |
| GET | `/booking-requests` | Own requests. `?scope=upcoming\|pending\|past&cursor` |
| GET | `/booking-requests/:id` | Own, or any for admins |
| PATCH | `/booking-items/:id` | `{ ifVersion, startsAt?, endsAt?, quantity? }`. Re-runs policy (D9). Returns the updated item, or a new pending replacement item. |
| POST | `/booking-items/:id/cancel` | `{ reason? }`. Releases or refunds budget. Outbox enqueues calendar delete. |
| POST | `/booking-requests/:id/cancel` | Cancels all cancellable items |

```ts
// packages/shared/src/api/booking.ts (abridged)
BookingDraft = {
  title: string,
  budgetId?: uuid,            // defaults to the user's primary group budget for the period
  notes?: string,
  override?: boolean,         // org_admin only: bump overlapping bookings (D2)
  items: Array<{
    resourceId: uuid,
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    quantity?: int >= 1,      // pooled / order
  }> (1..10)
}

BookingItem = { id, resourceId, resource: ResourceSummary, startsAt, endsAt, timezone,
                quantity, status, price: Money, holdExpiresAt?, approvals: ApprovalSummary[], version }
```

## 5. Approvals

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/approvals` | org_admin | The organisation's approval queue (D6). `?status=pending` Includes item, requester, price, reasons, budget impact. |
| POST | `/approvals/:id/approve` | org_admin | `{ comment? }`. 409 `INVALID_STATE` if already decided or expired. 403 if the admin is the requester. |
| POST | `/approvals/:id/reject` | org_admin | `{ comment }` (required) |

## 6. Budgets

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/budgets/:id` | member of group, or org_admin | Balance breakdown |
| GET | `/budgets/:id/ledger` | org_admin | Paginated ledger entries |

## 7. Assistant (see AI_DESIGN.md)

| Method | Path | Description |
|---|---|---|
| POST | `/assistant/conversations` | Create → `{ id }` |
| GET | `/assistant/conversations` | Own conversations |
| GET | `/assistant/conversations/:id` | Messages with rendered blocks |
| POST | `/assistant/conversations/:id/messages` | `{ text, clientContext?: { timezone, page?: { kind: 'resource'|'booking', id } } }` ("now" always comes from the server clock) → `{ message: { id, blocks: AssistantBlock[] } }`. Non-streaming in MVP; SSE streaming is a later enhancement. Rate-limited per user. |
| POST | `/assistant/proposals/:id/confirm` | `{ edits?: Partial<BookingDraft> }` + Idempotency-Key. Calls the same service as `POST /booking-requests`. Returns `BookingRequest`. |
| POST | `/assistant/proposals/:id/discard` | |

## 8. Administration

All routes are under `/admin`. Roles: `org_admin` for people, budgets and integrations; `resource_admin` or `org_admin` for catalog and policies.

| Area | Endpoints |
|---|---|
| Users | `GET /admin/users` · `POST /admin/users` (invite: email, name, roles, groups) · `PATCH /admin/users/:id` (roles, primaryGroup, status) |
| Groups | `GET/POST /admin/groups` · `PATCH/DELETE /admin/groups/:id` · `PUT /admin/groups/:id/members` (full set) |
| Locations | `GET/POST /admin/locations` · `PATCH /admin/locations/:id` |
| Resource types | `GET/POST /admin/resource-types` · `PATCH /admin/resource-types/:id` (`bookingMode` immutable once resources exist) |
| Resources | `GET/POST /admin/resources` · `PATCH /admin/resources/:id` · `POST /admin/resources/:id/deactivate` |
| Access grants | `GET/POST /admin/access-grants` · `DELETE /admin/access-grants/:id` |
| Booking rules | `GET/POST /admin/booking-rules` · `PATCH/DELETE /admin/booking-rules/:id` |
| Approval rules | `GET/POST /admin/approval-rules` · `PATCH/DELETE /admin/approval-rules/:id` |
| Policy check | `POST /admin/policy/simulate` `{ userId, draft }` → the preview as that user would see it ("why can't Dana book this?") |
| Budgets | `GET/POST /admin/budgets` · `POST /admin/budgets/:id/top-ups` `{ amountMinor, memo }` · `POST /admin/budgets/:id/adjustments` |
| Bookings | `GET /admin/bookings?resourceId&from&to&status` · `POST /admin/booking-items/:id/cancel` |
| Calendar | `GET /admin/calendar/connections` · `POST /admin/calendar/connections/:provider/oauth-start` → redirect URL · `GET /admin/calendar/oauth-callback` · `DELETE /admin/calendar/connections/:id` · `PUT /admin/resources/:id/calendar-link` `{ connectionId, externalCalendarId }` · `GET /admin/calendar/sync-status` · `GET /admin/calendar/conflicts` |
| Reports | `GET /admin/reports/utilisation?from&to&groupBy=resource\|type\|location` · `GET /admin/reports/expenditure?from&to&groupBy=group\|month` · `Accept: text/csv` supported |
| Audit | `GET /admin/audit-log?entityType&entityId&actorId&from&to` |

## 9. Platform

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/healthz` | none | Process alive |
| GET | `/readyz` | none | DB reachable, migrations applied |
| POST | `/webhooks/calendar/google` | provider channel token | Change notification → schedule incremental busy import. Returns 200 quickly. |
