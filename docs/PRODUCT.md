# Product Requirements — Workspace Booking

Status: **Draft for review** · Last updated: 2026-12-03

This document separates three kinds of statement:

- **[C] Confirmed**: stated in the product brief.
- **[A] Assumption**: our default where the brief is silent. Each links to an open decision (`D#`) below and can be changed.
- **[R] Recommendation**: our engineering/product advice.

## 1. Vision

An AI-powered workplace resource management platform. Employees book meeting rooms, company cars, catering, equipment and other organisational resources, either through a conversational assistant or through traditional visual booking flows. Administrators control who may book what, under which constraints, with which approvals and within which budgets.

## 2. Personas

| Persona | Goals | Frustrations today |
|---|---|---|
| **Employee** (e.g. Dana, project manager) | Book a room + catering for a client meeting in under a minute; know immediately if it's confirmed or waiting for approval. | Several tools for rooms, cars and catering; unclear rules; no idea how much budget is left. |
| **Approver** (e.g. Omer, team lead / budget holder) | Approve or reject quickly with the cost, policy reason and budget impact visible. | Approval requests arrive by email without context. |
| **Resource administrator** (e.g. facilities manager) | Add resources, set rules and availability, connect room calendars, see utilisation. | Spreadsheets; double bookings; rooms booked but unused. |
| **Organisation administrator** (e.g. operations / IT) | Manage users, groups and roles; allocate budgets; review spend. | No single view of spend; access managed by hand. |

[A] Approver is a role, not a separate user type: any employee can also be an approver.

## 3. Capabilities

### 3.1 Employee [C]
- E1 Discover resources and check availability.
- E2 Book resources manually or through natural language.
- E3 View, modify and cancel bookings.
- E4 Track booking requests and approval statuses.
- E5 View allocated and remaining budgets.
- E6 Receive booking confirmations and notifications.

### 3.2 Administrator [C]
- A1 Create and manage users, roles and groups.
- A2 Create and configure resource types and resources.
- A3 Define resource access permissions and booking constraints.
- A4 Configure approval requirements.
- A5 Allocate budgets and approve additional expenditure.
- A6 Connect resources to external calendars.
- A7 View usage history, resource utilisation and expenditure.

### 3.3 AI assistant [C]
- AI1 Understand employee intentions.
- AI2 Extract booking requirements from natural language.
- AI3 Ask relevant clarification questions.
- AI4 Search available resources.
- AI5 Recommend suitable alternatives.
- AI6 Compose multi-resource booking requests.
- AI7 Explain permissions, policies and budget constraints.
- AI8 Return structured responses the frontend renders as interactive cards, calendars and confirmation forms.
- AI9 Use only existing backend business services; never access the database directly; never override permissions or policies.

### 3.4 Non-functional [C unless marked]
- Organisation-level data isolation; role-based authorisation.
- Deterministic policy and booking engine; transactional booking and budget changes.
- Reliable external calendar synchronisation.
- Automated tests; maintainable, portable deployment.
- [A] UI language English; dates shown in the resource's timezone (and the user's when different).
- [A] Accessibility target WCAG 2.2 AA for core flows.
- [A] Up to ~5,000 users and ~2,000 resources per organisation; p95 API latency < 300 ms excluding AI calls.

## 4. Domain concepts

| Concept | Meaning |
|---|---|
| Organisation | A tenant. All data belongs to exactly one organisation. |
| Group | A set of users (team, department, office). Groups receive access grants and budgets. |
| Role | Organisation-wide capability: `employee`, `approver`, `resource_admin`, `org_admin`. |
| Resource type | A category with a **booking mode** and attribute definitions (e.g. "Meeting room": exclusive; capacity, AV). |
| Booking mode | `exclusive` (one booking per time slot: rooms, cars), `pooled` (N identical units: laptops), `order` (no time-slot clash, only lead time/capacity: catering). |
| Resource | A bookable thing of a type, optionally at a location. |
| Booking request | What the user submits; groups one or more **booking items** (e.g. room + catering + projector). |
| Booking item | One resource for one time range (and quantity). Has its own status. |
| Access grant | Allows a group to book a resource type, the resources at a location, or a single resource. |
| Booking rule | Constraint such as lead time, maximum duration, opening hours. |
| Approval rule | When a booking item needs approval, and by whom. |
| Budget | Money allocated to a group for a period. Changes are recorded in a ledger. |

## 5. User stories (MVP)

Acceptance criteria are summarised; full criteria live in `docs/TASKS.md`.

### Employee
- **US-E1** As an employee I can search resources by type, location, time, capacity and attributes, and see only resources I'm allowed to book, with availability.
  *AC: unauthorised resources never appear; busy slots (including external-calendar busy times) are shown as unavailable.*
- **US-E2** As an employee I can book one or more resources in one request and see the price, policy outcome and budget impact before submitting.
  *AC: preview and submit use the same policy engine; if any item is unavailable at submit time, nothing is booked and I see which item conflicted.*
- **US-E3** As an employee I can ask the assistant "Book a room for 6 people tomorrow at 10 with coffee for 6" and get a proposal card that I confirm.
  *AC: nothing is booked until I press Confirm; the card shows resolved date/time/timezone.*
- **US-E4** As an employee I can see my bookings grouped by upcoming / pending / past, and modify the time or cancel.
  *AC: modification re-runs policy and availability; cancel releases budget per policy.*
- **US-E5** As an employee I can see the status of each pending item and who it's waiting on.
- **US-E6** As an employee I can see my group budgets: allocated, committed, reserved (pending) and available.
- **US-E7** As an employee I get in-app and email notifications for confirmation, approval, rejection, expiry and cancellation.
- **US-E8** As an employee I can ask the assistant why I can't book something and get an explanation based on the actual policy result.

### Approver
- **US-P1** As an approver I see a queue of items awaiting my decision with cost, reason for approval and budget impact.
- **US-P2** As an approver I approve or reject with an optional comment; the requester is notified.

### Administrator
- **US-A1** Invite users, deactivate them, assign roles and group memberships.
- **US-A2** Create resource types (booking mode + attribute fields) and resources (location, capacity/quantity, price, buffer).
- **US-A3** Grant groups access to a type, location or resource.
- **US-A4** Define booking rules (lead time, min/max duration, opening hours, max active bookings).
- **US-A5** Define approval rules (always, cost over threshold, over budget, outside policy) with an approver group.
- **US-A6** Allocate a budget to a group for a period; approve additional expenditure requests.
- **US-A7** Connect a calendar account and link resources to external calendars; see sync status and errors.
- **US-A8** View utilisation per resource/type/location and expenditure per group/period; export CSV.
- **US-A9** View an audit log of administrative and booking actions, including actions initiated through the assistant.

## 6. MVP scope

### In scope [R]
- Single organisation per deployment in practice, with a multi-tenant-ready data model (`org_id` everywhere). See D24.
- Resource types: meeting rooms, cars (exclusive), equipment (pooled), catering (order).
- Manual booking flow and assistant booking flow, both ending in the same confirm step.
- Multi-item booking requests.
- Single-step approvals by approver group.
- Group budgets per period with ledger, reservations and over-budget approval.
- One calendar provider: push bookings to resource calendars, import busy times.
- In-app notifications; email notifications.
- Utilisation and expenditure reports with CSV export; audit log.

### Out of scope for MVP [R]
Recurring bookings · multi-level approval chains · SSO/SAML and SCIM provisioning · two-way calendar editing · waitlists and bumping · booking on behalf of others · mobile apps · Slack/Teams bots · payments/invoicing · car mileage/fuel tracking · check-in / no-show release · multiple currencies per organisation.

## 7. Open product decisions

Decisions were **deferred by the product owner on 2026-12-03**. Until decided, the default below is the working assumption used by all specification documents. Each is tagged where it affects design.

### Booking conflicts
| ID | Question | Working assumption |
|---|---|---|
| D1 | Does a pending (unapproved) item hold the slot? | Yes, until decided or until hold expiry (default 48 h, and never past start time). Then it expires and releases slot and budget. |
| D2 | Can priority users or admins bump existing bookings? | No. First come, first served. |
| D3 | Buffer/setup time between bookings? | Optional per-resource `buffer_before` / `buffer_after` minutes. |
| D4 | Recurring bookings in MVP? | No. |
| D5 | Multi-item request semantics | Creation is all-or-nothing. Afterwards each item is approved/cancelled independently; requester is notified if an item is rejected. |

### Approvals
| ID | Question | Working assumption |
|---|---|---|
| D6 | Who approves? | Members of an approver group named on the approval rule; any one member decides. Requester never approves their own item. |
| D7 | Approval triggers | `always`, `cost_over` threshold, `over_budget`, `outside_policy` (soft rules). |
| D8 | Approval timeout | Item expires at hold expiry; slot and budget released; requester notified. |
| D9 | Modifying a confirmed item | Re-run policy; requires approval again only if the new evaluation requires approval. Old slot kept until new one is confirmed. |

### Budgets
| ID | Question | Working assumption |
|---|---|---|
| D10 | Budget holder | Group. A user books against one of their groups' budgets (default: primary group). |
| D11 | Period and rollover | Configurable per organisation (monthly/quarterly/annual); no rollover. |
| D12 | Over budget | Item routes to an over-budget approval by the budget's approver group; approval records a top-up. Not a hard block. |
| D13 | Pricing units | Per booking, per hour, or per unit (e.g. per person). Integer minor units. |
| D14 | Cancellation refund | Full release of reserved/committed amount. No fees in MVP. |
| D15 | Currencies | One currency per organisation. |

### Calendar synchronisation
| ID | Question | Working assumption |
|---|---|---|
| D16 | First provider | Google Workspace (Microsoft 365 second). Provider adapter interface keeps this swappable. |
| D17 | Direction | Our system is source of truth. Push our bookings to resource calendars; import external busy times as blocks. No inbound edits. |
| D18 | Invite on employee's personal calendar? | Yes, requester added as attendee on the pushed event, if the provider allows. |

### Resource permissions
| ID | Question | Working assumption |
|---|---|---|
| D19 | Grant model | Allow-only grants from group → resource type, location or resource. No deny rules. Admins bypass grants for viewing, not for booking rules. |
| D20 | Booking on behalf of others | Not in MVP. |
| D21 | Visibility | Resources a user can't book are hidden. Other people's bookings show as "Busy" without names (admins see names). |

### Platform
| ID | Question | Working assumption |
|---|---|---|
| D22 | Identity provider | Supabase Auth (email magic link + Google). Enterprise SSO not in MVP. |
| D23 | Backend hosting / managed Postgres | Undecided. Any container host + managed Postgres 16+; local via Docker Compose. Needed before first staging deploy (end of M2). |
| D24 | Tenancy | Multi-tenant data model; organisations created by a platform operator script (no self-serve signup). |
| D25 | Data residency, GDPR, transcript retention | EU region where available; assistant transcripts kept 90 days; audit log 2 years. |
| D26 | Email provider | Undecided; behind a small `EmailSender` port with a console implementation for dev. |
| D27 | Project/repo name | `workspace-booking` (decided). |

## 8. Success measures [R]
- 80% of bookings completed in under 60 seconds (manual) / 3 turns (assistant).
- Zero double bookings of exclusive resources (enforced by database constraint).
- Budget ledger reconciles to the cent with confirmed bookings in every period.
- ≥ 90% pass rate on the assistant evaluation set before enabling it for users.
