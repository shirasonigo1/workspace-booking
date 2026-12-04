# Product Requirements — Workspace Booking

Status: **Decisions recorded 2026-12-03** · Last updated: 2026-12-03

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
| **Approver** = an org admin in this version (D6) | Approve or reject quickly with the cost, policy reason and budget impact visible. | Approval requests arrive by email without context. |
| **Resource administrator** (e.g. facilities manager) | Add resources, set rules and availability, connect room calendars, see utilisation. | Spreadsheets; double bookings; rooms booked but unused. |
| **Organisation administrator** (e.g. operations / IT) | Manage users, groups and roles; allocate budgets; review spend. | No single view of spend; access managed by hand. |

Approvals are handled by org admins in this version (D6). A separate approver role may return later.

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
| Role | Organisation-wide capability: `employee`, `resource_admin`, `org_admin` (D6 removed `approver`). |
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

### Approver (org admin, D6)
- **US-P1** As an approver I see a queue of items awaiting my decision with cost, reason for approval and budget impact.
- **US-P2** As an approver I approve or reject with an optional comment; the requester is notified.

### Administrator
- **US-A1** Invite users, deactivate them, assign roles and group memberships.
- **US-A2** Create resource types (booking mode + attribute fields) and resources (location, capacity/quantity, price).
- **US-A3** Grant groups access to a type, location or resource.
- **US-A4** Define booking rules (lead time, min/max duration, opening hours, max active bookings).
- **US-A5** Define approval rules (always, cost over threshold, over budget, outside policy). All approvals go to org admins (D6).
- **US-A10** As an org admin I can book over an existing booking (bump). The bumped booking is cancelled, its budget released and its owner notified with the reason (D2).
- **US-A6** Allocate a budget to a group for a period; approve additional expenditure requests.
- **US-A7** Connect a calendar account and link resources to external calendars; see sync status and errors.
- **US-A8** View utilisation per resource/type/location and expenditure per group/period; export CSV.
- **US-A9** View an audit log of administrative and booking actions, including actions initiated through the assistant.

## 6. MVP scope

### In scope [R]
- One organisation (D24), with a multi-tenant-ready data model (`org_id` everywhere).
- Resource types: meeting rooms, cars (exclusive), equipment (pooled), catering (order).
- Manual booking flow and assistant booking flow, both ending in the same confirm step.
- Multi-item booking requests.
- Single-step approvals by any org admin (D6). Org admins can bump bookings (D2).
- Group budgets per period with ledger, reservations and over-budget approval.
- Google Calendar sync **via a mock adapter** (D16, D18): push bookings and invites, import busy times.
- In-app notifications; email through a mock sender, Gmail later (D26).
- Utilisation and expenditure reports with CSV export; audit log.

### Out of scope for MVP [R]
Recurring bookings · multi-level approval chains · SSO/SAML and SCIM provisioning · two-way calendar editing · waitlists and bumping · booking on behalf of others · mobile apps · Slack/Teams bots · payments/invoicing · car mileage/fuel tracking · check-in / no-show release · multiple currencies per organisation.

## 7. Product decisions

Decided by the product owner on **2026-12-03**. "Owner's words" quotes the answer where it changed the proposed default. Later changes go in a new dated row, not an edit.

### Booking conflicts
| ID | Decision |
|---|---|
| D1 | **Rooms confirm instantly when free**, unless an admin adds an approval rule for that room or cost (owner: "if the room is free approve immediately"). Items that need approval are `pending_approval` and **hold the slot** until decided or until the hold expires (48 h, never past start time). Expired holds release slot and budget. Concurrency is optimistic: an insert that overlaps fails on the database constraint (ADR-0007), with no pre-locking for exclusive resources. |
| D2 | **Org admins can bump** an existing booking (owner: "yes for now"). The bumped item is cancelled with reason `bumped`, its budget is released, and its owner is notified. Everyone else is first come, first served. Priority users are not in this version. |
| D3 | **No buffers** between bookings in this version. |
| D4 | No recurring bookings in the MVP. |
| D5 | Multi-item requests are created all-or-nothing. Afterwards each item is approved or cancelled on its own, and the requester is told if an item is rejected. |

### Approvals
| ID | Decision |
|---|---|
| D6 | **Any org admin approves** (owner: "Admin approve"). One approval queue is visible to all org admins, and any one of them decides. There are no per-rule approver groups and no separate `approver` role in this version. Nobody approves their own request. |
| D7 | Approval triggers: resource type, cost over a threshold, outside policy (duration or lead time), over budget. |
| D8 | Timeout: the item expires, and slot and budget are released. |
| D9 | Editing a confirmed booking re-runs policy. Approval is needed again only if the new evaluation requires it. |

### Budgets
| ID | Decision |
|---|---|
| D10 | Budgets are held by groups. |
| D11 | Period is set per organisation (monthly, quarterly or annual), with no rollover. |
| D12 | Over budget goes to an additional-expenditure approval (by an org admin), not a block. |
| D13 | Pricing per booking, per hour, or per unit/person. No car mileage. |
| D14 | Cancelling fully releases or refunds the amount. No cancellation fees yet. |
| D15 | One currency per organisation. |

### Calendar synchronisation
| ID | Decision |
|---|---|
| D16 | Google Workspace first. **The MVP uses a mock Google Calendar adapter** that behaves like the real one (events, busy times, failures), behind the same provider interface. The real Google adapter comes later. |
| D17 | Our system is the source of truth. We push bookings out and import busy times. No inbound edits. |
| D18 | Bookings appear on the requester's personal calendar as an invite, **via the same mock** in this version. |

### Resource permissions
| ID | Decision |
|---|---|
| D19 | Allow-only grants from groups to a resource type, location or single resource. No deny rules. |
| D20 | No booking on behalf of others in the MVP. |
| D21 | Resources a user can't book are hidden. Other people's bookings show as "Busy" without names (admins see names). |

### Platform
| ID | Decision |
|---|---|
| D22 | Supabase Auth (email magic link). No enterprise SSO. |
| D23 | **API on Vercel** (Express as a Vercel Function, **Hobby plan**). **Database on Supabase Postgres**. ~~Web app on Netlify~~ (superseded by D28), proxying `/api/*` to Vercel. Hobby allows at most daily scheduled jobs, so background work is designed not to depend on frequent cron (ADR-0015). See ADR-0014. |
| D24 | **One organisation for now.** The data model keeps `org_id` and the isolation rules (ADR-0005), because they're already built and cheap to keep. There's no organisation sign-up flow, and the organisation is created by the seed. |
| D25 | Data residency, GDPR and transcript retention: **nothing implemented now** (owner: "just mock, do nothing now"). Transcripts are stored, with no retention job. Revisit before real users. |
| D26 | Email via **Google** (Gmail / Google Workspace). Built behind an `EmailSender` interface. Development uses a console/mock sender, and the Gmail adapter comes with M7. |
| D27 | Project name `workspace-booking`. |
| D28 | 2026-12-03: **Web app on Vercel too**, no Netlify. Two Vercel projects (web, API) in one account; the web project proxies `/api/*` to the API project (ADR-0016). Replaces the Netlify part of D23. |
| D29 | 2026-12-03: **First deploy moves to after M4** (owner: "the deploy will wait after M4"). M2 is done locally; T2.11 runs once M4 is complete. |

## 8. Success measures [R]
- 80% of bookings completed in under 60 seconds (manual) / 3 turns (assistant).
- Zero double bookings of exclusive resources (enforced by database constraint).
- Budget ledger reconciles to the cent with confirmed bookings in every period.
- ≥ 90% pass rate on the assistant evaluation set before enabling it for users.
