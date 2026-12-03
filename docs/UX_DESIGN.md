# UX Design — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03
Stack: React + Tailwind + shadcn/ui. Desktop-first, responsive down to 375 px. Target WCAG 2.2 AA.

## 1. Information architecture

```mermaid
flowchart TB
  root["App shell<br/>(top bar: search · notifications · profile; assistant drawer on every page)"]
  root --> home["Home<br/>assistant + upcoming + pending"]
  root --> book["Book<br/>browse & search"]
  root --> mine["My bookings<br/>upcoming · pending · past"]
  root --> appr["Approvals<br/>(org admins, D6)"]
  root --> bud["Budgets"]
  root --> admin["Admin<br/>(resource_admin / org_admin)"]
  book --> bt["By type: Rooms · Cars · Equipment · Catering"]
  book --> rd["Resource detail + availability"]
  book --> cart["Booking draft (multi-item)<br/>→ Review & confirm"]
  admin --> ap["People: users · groups · roles"]
  admin --> ar["Resources: locations · types · resources"]
  admin --> apol["Policies: access · booking rules · approval rules · simulator"]
  admin --> ab["Budgets: allocations · top-ups · ledger"]
  admin --> ai["Integrations: calendar connections · links · sync status · conflicts"]
  admin --> arep["Reports: utilisation · expenditure"]
  admin --> aud["Audit log"]
```

Navigation items are hidden when the role is missing. The API enforces the same rules regardless.

## 2. Key screens

| Screen | Content | Primary action |
|---|---|---|
| Home | Assistant input (large), upcoming bookings (next 7 days), pending items with "waiting on …", budget mini-summary | Ask / Book |
| Book → search | Filters (type, location, date, time range, capacity, attributes), results as **ResourceCards** with free/busy strip | Add to draft |
| Resource detail | Photos/description, attributes, rules summary ("book up to 30 days ahead, max 4 h"), price, week **AvailabilityGrid** | Select slot |
| Booking draft | List of items (can mix types), shared title/notes, budget selector, live **preview** per item (available, outcome, price), total + budget impact | Confirm |
| My bookings | Tabs: Upcoming / Pending / Past. Item rows with status badge | Modify / Cancel |
| Approvals | Queue table: requester, resource, when, price, reason badge(s), budget impact | Approve / Reject (comment) |
| Budgets | Per group: allocated, committed, reserved, available bar; recent ledger for org admins | — |
| Admin › Policies › Simulator | Pick user + draft → shows the same preview the user would get | — |
| Admin › Integrations | Connections with status, resources ↔ calendars mapping, last sync, error and conflict list | Connect / Link / Retry |

## 3. Shared domain components

Used by **both** manual flows and assistant blocks (ADR-0011). These are the only renderers for AI blocks.

| Component | Used for |
|---|---|
| `ResourceCard` | search results, `resource_cards` block |
| `AvailabilityGrid` | resource detail, `availability_grid` block |
| `BookingDraftCard` | draft page, `booking_proposal` block (editable, Confirm/Edit/Discard) |
| `PolicyOutcome` | badge + reason list from `PolicyReason[]`; used in preview, approvals, `policy_explanation` block |
| `BudgetMeter` | budgets page, preview, `budget_summary` block |
| `StatusBadge` | `confirmed` · `pending approval` · `rejected` · `expired` · `cancelled` (colour + text, not colour alone) |
| `ClarificationChips` | `clarification` block: quick-reply buttons plus free text |

## 4. User journeys

### 4.1 Book through the assistant

```mermaid
flowchart LR
  a["Type request on Home<br/>or in drawer"] --> b{Enough info?}
  b -- no --> c["Clarification chips<br/>(e.g. 'How many people?')"] --> a
  b -- yes --> d["Proposal card<br/>+ alternatives"]
  d -- Edit --> e["Edit inline → re-preview"] --> d
  d -- Confirm --> f{Outcome}
  f -- confirmed --> g["Success toast + item in Upcoming<br/>+ email"]
  f -- needs approval --> h["Item in Pending<br/>'waiting on Facilities'"]
  f -- conflict at submit --> i["Card shows which item conflicted<br/>+ suggested alternatives"] --> d
```

### 4.2 Book manually (multi-item)

Search rooms → pick slot → **Add to draft** → "Add catering?" suggestion → pick catering → Draft page shows live preview → Confirm → result page with per-item status.

### 4.3 Approve

Notification "2 requests need your approval" → Approvals queue → row expands to show details, reasons and budget impact → Approve (one click) or Reject (comment required) → requester notified.

### 4.4 Over budget

The draft preview shows "Exceeds Marketing budget by €80 — needs admin approval". The user can still Confirm, and the item becomes pending with an `OVER_BUDGET` reason. When the approver approves, the top-up and commit are recorded together.

### 4.5 Admin bump (D2)

An org admin picks a busy slot. The grid shows who holds it, and the draft shows "Overrides Dana's booking (10:00–11:00)" with a required reason. On Confirm, the admin's booking is created, Dana's is cancelled and released, and Dana gets a notification with the reason.

### 4.6 Admin: add a resource type and resource

Admin › Resources › Types › New → name, booking mode (explained with examples), attribute fields builder → Save → New resource (form generated from attribute fields) → Access tab (grant to groups) → Calendar tab (optional link).

## 5. Interaction rules

- **Time display:** in the resource's timezone, with the user's local time shown when they differ ("10:00 London · 12:00 your time").
- **Nothing is booked silently.** Every create, modify or cancel shows a review step. The assistant never bypasses it.
- **Optimistic UI only for read-state** (e.g. marking notifications read). Never for bookings.
- **Errors** show the API's `PolicyReason` messages, with the alternatives action next to them.
- **Empty states** teach the user, e.g. "No rooms you can book in Haifa. Ask your admin for access."
- **Assistant drawer** keeps context of the current page (e.g. on a resource detail page, "book this Thursday" refers to that resource). The page context is sent as `clientContext`.
- **Accessibility:** keyboard-navigable grids and cards, focus management after assistant replies, `aria-live` for new assistant messages, 4.5:1 contrast.
