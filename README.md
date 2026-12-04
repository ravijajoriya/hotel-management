# Hotel QR Ordering App

Guests scan a table QR code, browse the menu, order, follow preparation status and call for service. Kitchen staff work a live ticket queue; waiters handle service requests and staff-only item cancellation; managers run the menu, tables, QR codes and staff.

Built from the *Hotel QR Ordering App — Developer handoff (Draft v1)*.

## Stack

- Next.js 16 (App Router) + TypeScript, Tailwind CSS 4
- PostgreSQL + Prisma 7 (migrations, `@prisma/adapter-pg` driver)
- Zod for request validation, Vitest for tests
- Live updates by polling for the first release (realtime is a later optimisation; the database is the source of truth)

## Setup

Requirements: Node 20.19+ and a PostgreSQL server.

```bash
npm install                      # also generates the Prisma client
cp .env.example .env             # then edit DATABASE_URL, TEST_DATABASE_URL, SESSION_SECRET
createdb hotel_qr                # or create the databases another way
createdb hotel_qr_test
npm run db:deploy                # apply migrations
npm run db:seed                  # demo hotel, staff, tables, QR links, menu
npm run dev                      # http://localhost:3000
```

The seed prints a guest link for each table and writes them to `.demo-qr-links.txt` (git-ignored). Open one on a phone or in a narrow browser window to act as a guest.

Demo staff accounts (password `password123`, demo data only):

| Email | Role | Lands on |
|---|---|---|
| admin@demo.hotel | admin | Orders / management |
| manager@demo.hotel | manager | Orders / management |
| waiter@demo.hotel | waiter | Floor |
| kitchen@demo.hotel | kitchen | Kitchen |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Start the dev server |
| `npm run check` | Typecheck, lint and run tests |
| `npm test` | Run tests against `TEST_DATABASE_URL` (wiped between tests) |
| `npm run db:migrate` | Create/apply a migration after editing `prisma/schema.prisma` (then run `npm run db:generate` and restart `npm run dev`, which keeps the old client in memory) |
| `npm run db:deploy` | Apply migrations (production / CI) |
| `npm run db:seed` | Re-create demo data |
| `npm run db:reset` | Drop, re-migrate and re-seed the dev database |

## Project layout

```
prisma/              schema, migrations, seed
src/server/          business rules (server only): auth, guest sessions, tables/QR, menu, settings,
                     ordering (quote + idempotent submit), money, derived order status,
                     kitchen (item state machine, ticket queue), service requests + floor snapshot,
                     cancellation (staff-only, audited), admin order history
src/app/api/         route handlers: guest/*, auth/*, admin/*, staff/*, kitchen/*
src/app/t/[token]    guest QR app
src/app/(staff)/     staff screens, guarded by role: admin/*, floor, kitchen
src/components/      shared UI
tests/               integration tests (call route handlers directly against a test DB)
```

## Security model

- **QR tokens** are 256-bit random strings; only their SHA-256 hash is stored. A lost or copied QR is revoked and a new one issued (it cannot be shown again).
- **Guests** get a signed, http-only cookie naming their table session and the QR they scanned. The table and hotel always come from that, never from a client parameter. Revoking the QR or closing the session ends access.
- **Staff** sign in with email + password (scrypt). The signed cookie holds only user and hotel ids; membership, role and active flags are re-checked on every request, so deactivation takes effect immediately.
- Every staff query is scoped to the signed-in hotel. Roles: `kitchen` (kitchen screen), `waiter` (floor), `manager`/`admin` (everything, including management).
- Money is `NUMERIC` in the database and `Decimal` in code; the server computes all prices and totals.
- Sensitive management edits (prices, availability, QR issue/revoke, settings) and item cancellations are written to `audit_logs`.
- **Guests cannot cancel.** There is no guest cancel endpoint; guests send a "cancel an item" request and a waiter or manager cancels it with a reason. Items already cooking or ready need an explicit confirmation; served items can't be cancelled.

## Assumptions (defaults from the handoff; confirm with the hotel)

- One hotel in the first deployment; `hotel_id` is on every core table for multi-property later.
- A table session is shared: everyone at the table can place separate orders into it.
- Tax and service charge are per-hotel settings (demo: 5% tax, no service charge, INR, prices exclude tax). When prices exclude tax, tax is charged on subtotal + service charge.
- "Request bill" notifies a waiter; there is no online payment in this release.
- Deviation from the schema blueprint: `table_sessions` has no `session_token_hash`. Because the session is shared by several guests, each guest holds a signed cookie (session id + QR token id) instead of a shared secret.

## Build progress

| Phase | Status |
|---|---|
| 1. Foundation: schema, staff sign-in, tables, QR tokens | Done |
| 2. Menu: admin editor, guest menu | Done |
| 3. Ordering: cart, submit, table session, order status | Done |
| 4. Kitchen: live ticket queue | Done |
| 5. Service requests | Done |
| 6. Staff cancellation | Done |
| 7. Hardening (+ staff management screen) | Next |
