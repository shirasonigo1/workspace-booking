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
| Idempotency | `Idempotency-Key` header **required** on `POST /booking-requests`, `/assistant/proposals/:id/confirm`, `/approvals/:id/*` and `/budgets/:id/top-ups`. A replay with the same key and body returns the original response. The same key with a different body returns `409 IDEMPOTENCY_MISMATCH`. Only successful responses are stored, so a request that failed (409, 422) can be retried with the same key. Keys are per user, 8–200 characters, kept 24 h. |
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
| 429 | `RATE_LIMITED` | Mainly assistant endpoints (`details.retryAfterSeconds`) |
| 500 | `INTERNAL` | |
| 503 | `UNAVAILABLE` | The assistant is switched off (`OPENAI_*` unset). Manual booking still works. |

`PolicyReason` = `{ code: 'NO_ACCESS' | 'LEAD_TIME' | 'MAX_DURATION' | 'OUTSIDE_HOURS' | 'MAX_ACTIVE' | 'OVER_BUDGET' | 'NO_BUDGET_GROUP' | 'COST_OVER_THRESHOLD' | 'APPROVAL_REQUIRED' | …, message, ruleId?, params, effect: 'deny' | 'needs_approval' }`. `effect` says whether the reason refuses the item (a hard rule) or only sends it to approval (a soft rule or an approval rule, ADR-0017). The UI and the assistant both render reasons from this structure. Neither invents its own explanations.

## 2. Session and profile

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/me` | any | User, organisation (timezone, currency), roles, groups, `primaryGroupId` |
| GET | `/me/budgets` | any | `?periodStart=YYYY-MM-01` (default: the current period) → `BudgetList` `{ period: {start, end, label}, periodKind, items: BudgetSummary[] }` for the user's groups. `BudgetSummary` = `{ id \| null, group, period, allocated, reserved, committed, available, hasAllocation }` (Money each). `id` is null while a group has no budget for that period, which means €0 (ADR-0018). |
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
| GET | `/resources/:id/availability` | `?from&to` → `{ bookingMode, quantity, timezone, busy: [{startsAt, endsAt, kind: 'booking'\|'external', quantity, mine, holderName?}], openingHours }`, max 31-day window. `holderName` only for org admins (D21). Pooled free units = `quantity` − peak overlapping usage. |
| POST | `/availability/search` | `{ typeId, locationId?, startsAt, endsAt, quantity?, minCapacity?, alternatives? }` → `{ items: [{resource, freeQuantity}], alternatives }`: resources free and allowed by hard rules for the whole interval, smallest fitting capacity first. With `alternatives: true` and nothing free, nearby times are suggested. |

## 4. Bookings

| Method | Path | Description |
|---|---|---|
| POST | `/booking-requests/preview` | Body = `BookingDraft`. Returns per-item `{ available, conflicts[], wouldBump, policy: {outcome: 'allowed'\|'needs_approval'\|'denied', reasons[]}, price, alternatives[] }` plus `total`, `budget` and `canSubmit` (every item available and not denied; items that need approval can be submitted). `budget` = `{ group \| null, lines: [{ period, budgetId \| null, availableBefore, charge, availableAfter }] }` for the paying group, one line per period touched; null when nothing is priced. An item that doesn't fit gets an `OVER_BUDGET` reason (needs approval, D12); a priced item with no group to pay gets `NO_BUDGET_GROUP` (deny). Writes nothing. |
| POST | `/booking-requests` | Body = `BookingDraft`. Creates request and items atomically (D5). `201` → `BookingRequest`. Errors: 409 / 422 as above. With `override: true` (**org_admin only**, D2) overlapping bookings are bumped instead of returning 409. The response lists `bumpedItemIds`. Non-admins get 403. |
| GET | `/booking-requests` | Own requests. `?scope=upcoming\|pending\|past&cursor` |
| GET | `/booking-requests/:id` | Own, or any for admins |
| PATCH | `/booking-items/:id` | `{ ifVersion, startsAt?, endsAt?, quantity? }`. Re-runs policy (D9). Returns the updated item, or a new pending replacement item (`replacesItemId` set). 409 `INVALID_STATE` if a change is already waiting. |
| POST | `/booking-items/:id/cancel` | `{ reason? }`. Releases or refunds budget. Cancelling an item also cancels its pending change. Outbox enqueues calendar delete. |
| POST | `/booking-requests/:id/cancel` | Cancels all cancellable items |

```ts
// packages/shared/src/api/booking.ts (abridged)
BookingDraft = {
  title: string,
  budgetGroupId?: uuid,       // which of the user's groups pays (ADR-0018); default: primary group, else the only group
  notes?: string,
  override?: boolean,         // org_admin only: bump overlapping bookings (D2)
  items: Array<{
    resourceId: uuid,
    startsAt: isoDateTime,
    endsAt: isoDateTime,
    quantity?: int >= 1,      // pooled / order
  }> (1..10)
}

BookingItem = { id, requestId, resource: ResourceSummary, startsAt, endsAt, timezone,
                quantity, status, price: Money, holdExpiresAt, cancelReason,
                replacesItemId,            // a pending change of that item (D9)
                approval: null | { id, status, reasons[], decidedBy, decidedAt, comment },
                version }
```

**Pricing** (integer minor units): `free` = 0 · `per_booking` = unit price once per item · `per_unit` = unit × quantity · `per_hour` = unit × quantity × minutes / 60, rounded half up.

**Conflicts at submit** (409 `BOOKING_CONFLICT`): `details.items[] = { index, conflicts[], alternatives[] }`, only for the items that failed; nothing is created (D5). Conflict kinds: `booking` (another hold or confirmed booking), `external` (calendar busy block), `capacity` (pooled: `requested`, `available`), `draft` (two items of the same draft overlap on one resource). A pending hold past `holdExpiresAt` never conflicts and is marked expired in the same transaction (ADR-0015).

**Approval** (M3, ADR-0017): an item that only breaks soft rules or matches approval rules is created `pending_approval`, holding its slot until `holdExpiresAt` = the earlier of now + 48 h and its start, with one approval task listing the reasons. The requester and the org admins (not the requester themself) are notified. The request total counts a pending change once (its original is already in it).

**Policy denial** (422 `POLICY_DENIED`): `details.items[] = { index, reasons[] }`, with only the `deny` reasons. Hard rules in M2: `IN_PAST` (start more than 5 min ago), `LEAD_TIME`, `MAX_LEAD`, `MIN_DURATION`, `MAX_DURATION`, `OUTSIDE_HOURS`, `MAX_ACTIVE`. Per field the most specific rule wins (resource > location > type > org).

**Modify**: only `confirmed` items that have not started. If the new values are allowed, the item is moved, resized or re-quantified in place and re-priced. If they need approval, a pending replacement is created beside the original, which stays confirmed; approving the change cancels the original (reason "replaced by an approved change"), rejecting or expiry leaves it. A conflict or denial leaves the original unchanged.

## 5. Approvals

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/approvals` | org_admin | The organisation's queue (D6), newest first. `?status=pending\|decided&limit&cursor` → `{ items: ApprovalQueueItem[], nextCursor }`, each `{ id, status, reasons, decidedBy, decidedAt, comment, createdAt, requester, request: {id, title}, item: BookingItem, budget }`. `budget` = `{ group, period, available, topUp }` for a priced item (null when free): `available` counts this item's reservation; `topUp` is what approving would add to the budget (ADR-0018 §4). A task whose hold ran out is listed under `decided` as `expired`. |
| POST | `/approvals/:id/approve` | org_admin | `{ comment? }` → the decided `ApprovalQueueItem`; the item becomes `confirmed` (a change replaces its original). 409 `INVALID_STATE` if already decided; if the hold has run out, 409 and the item expires. 403 if the admin is the requester. Another org's task → 404. |
| POST | `/approvals/:id/reject` | org_admin | `{ comment }` (required, 1–500 chars); the item becomes `rejected` and its slot is released. Same errors as approve. |

## 6. Budgets

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/budgets/:id` | member of group, or org_admin | `BudgetSummary`. Anyone else (and another organisation) → 404. |
| GET | `/budgets/:id/ledger` | org_admin | `?limit&cursor` → `{ items: [{ id, kind, amount, item: {id, requestId, resourceName} \| null, createdBy, actorKind, memo, createdAt }], nextCursor }`, newest first. `amount` is signed only for adjustments. |

Charging (ADR-0018): a request's priced items are charged to the paying group's budget for the period containing each item's start (organisation time zone and period, D11). Confirmed → `commit`; pending → `reserve`; approval → `release_reservation` + `top_up` of any overspend + `commit`; rejection, expiry and cancellation of a pending item → `release_reservation`; cancelling or bumping a confirmed item → `refund` (D14). A group with no budget for a period has €0, so its priced items need approval; the budget is created on first charge. `BookingRequest` carries `fundingGroup: {id, name} \| null`.

## 7. Assistant (see AI_DESIGN.md)

| Method | Path | Description |
|---|---|---|
| POST | `/assistant/conversations` | `{ title? }` → 201 `ConversationSummary` `{ id, title, createdAt, lastActivityAt }`. The first message sets an empty title. |
| GET | `/assistant/conversations` | Own conversations, most recent activity first (50) → `ConversationList` |
| GET | `/assistant/conversations/:id` | `ConversationDetail`: the messages, oldest first; assistant blocks are `RenderedBlock`s hydrated at read time (current names, prices, states). Someone else's → 404. |
| POST | `/assistant/conversations/:id/messages` | `{ text, clientContext?: { timezone, page?: { kind: 'resource'|'booking', id } } }` ("now" always comes from the server clock) → `SendMessageResponse` `{ message: { id, blocks: RenderedBlock[] } }` (T5.5: the model's ids replaced with fresh data; ids the user can't see dropped). Non-streaming in MVP; SSE streaming is a later enhancement. Rate limit: 20 messages per user per 10 minutes, across conversations → `429 RATE_LIMITED` with `retryAfterSeconds`; a refused message is not stored. Assistant off → `503 UNAVAILABLE`. |
| POST | `/assistant/proposals/:id/confirm` | `ConfirmProposalRequest` `{ edits?: { title?, notes?, budgetGroupId?, items? } }` (new bookings only; no `override`) + Idempotency-Key. Calls the same booking service as the manual flow with the user's context (`source: 'assistant'`). Returns `BookingRequest`: 201 when it booked, 200 for a change, a cancellation or a replay. Once only (ADR-0019): confirming again returns the same request. Expired or discarded → `409 INVALID_STATE`; slot taken → `409 BOOKING_CONFLICT` and the proposal stays open; a change made by hand since → `409 VERSION_CONFLICT`. Another user's or organisation's proposal → 404. |
| POST | `/assistant/proposals/:id/discard` | → `AssistantProposal` (`discarded`, or `expired` if it already was). Repeating it is fine; a confirmed proposal → `409 INVALID_STATE`. |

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
| Booking rules | `GET/POST /admin/booking-rules` · `PATCH/DELETE /admin/booking-rules/:id`. `enforcement: 'hard'\|'soft'` (default `hard`). |
| Approval rules | `GET/POST /admin/approval-rules` `{ name, scope, trigger: 'always'\|'cost_over', thresholdMinor }` (threshold only and always for `cost_over`; approval when the item's price is **above** it) · `PATCH /admin/approval-rules/:id` `{ name?, thresholdMinor? }` (scope and trigger are fixed) · `DELETE` |
| Policy check | `POST /admin/policy/simulate` `{ userId, draft }` → the preview as that user would see it plus `user: {id, displayName}` ("why can't Dana book this?"). Resources they can't book are still assessed, with a `NO_ACCESS` denial first. Holder names in conflicts only when the caller is an org admin. Writes nothing. |
| Budgets | `GET /admin/budgets?periodStart` → `BudgetList` of every group · `POST /admin/budgets` `{ groupId, periodStart, amountMinor > 0, memo? }` → 201 `BudgetSummary`: the one allocation (409 `ALREADY_EXISTS` for a second; a period start that doesn't fit the organisation's period → 400) · `POST /admin/budgets/:id/top-ups` `{ amountMinor > 0, memo }` + Idempotency-Key · `POST /admin/budgets/:id/adjustments` `{ amountMinor ≠ 0 (signed), memo }`. All audited (`budget.allocated`, `budget.topped_up`, `budget.adjusted`). Deleting a group with budgets or bookings charged to it → 409. |
| Bookings | `GET /admin/bookings?resourceId&from&to&status` · `POST /admin/booking-items/:id/cancel` |
| Calendar | `GET /admin/calendar/connections` · `POST /admin/calendar/connections/:provider/oauth-start` → redirect URL · `GET /admin/calendar/oauth-callback` · `DELETE /admin/calendar/connections/:id` · `PUT /admin/resources/:id/calendar-link` `{ connectionId, externalCalendarId }` · `GET /admin/calendar/sync-status` · `GET /admin/calendar/conflicts` |
| Reports | `GET /admin/reports/utilisation?from&to&groupBy=resource\|type\|location` · `GET /admin/reports/expenditure?from&to&groupBy=group\|month` · `Accept: text/csv` supported |
| Audit | `GET /admin/audit-log?entityType&entityId&actorId&action&from&to&limit&cursor` (org_admin) → `{ items: [{ id, createdAt, actor, actorKind, action, entityType, entityId, data }], nextCursor }`, newest first |

## 9. Platform

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/healthz` | none | Process alive |
| GET | `/readyz` | none | DB reachable, migrations applied |
| GET | `/api/v1/internal/cron/daily` | `Authorization: Bearer <CRON_SECRET>` | Daily tidy-up (T3.5, ADR-0015): expires overdue holds in every organisation, closes their approval tasks, notifies requesters, and delivers pending outbox events before replying. → `{ job, result: { expired, delivered } }`. Wrong or missing secret → 401; `CRON_SECRET` unset → 404. Correctness never depends on it running. |
| POST | `/webhooks/calendar/google` | provider channel token | Change notification → schedule incremental busy import. Returns 200 quickly. |
