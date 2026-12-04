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
| `npm run build` / `npm start` | Production build / serve it |
| `npm run db:backup` | Dump the database to `backups/<db>-<timestamp>.dump` (keeps the newest 14; `KEEP=n`, `BACKUP_DIR=...`) |
| `npm run db:restore -- <file>` | Restore a dump into `TARGET_DATABASE_URL` (or `DATABASE_URL`). **Replaces all data**; asks you to type the database name |

## Project layout

```
prisma/              schema, migrations, seed
src/server/          business rules (server only): auth, guest sessions, tables/QR, menu, settings,
                     ordering (quote + idempotent submit), money, derived order status,
                     kitchen (item state machine, ticket queue), service requests + floor snapshot,
                     cancellation (staff-only, audited), admin order history, staff management
src/instrumentation.ts  start-up config check + structured logging of every uncaught server error
scripts/             database backup / restore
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
- **Tenant boundaries** are tested (`tests/tenant-boundary.test.ts`): staff and guests of one hotel get a 404 for every id-addressed endpoint of another hotel, and nothing in the other hotel changes.
- **Staff management**: managers add staff, change roles, deactivate and reset passwords. Only admins can create or change admins; nobody can deactivate or demote themselves; the last active admin can't be removed (checked under a row lock). All changes are audited. A password reset is refused for an account that also belongs to another property.
- **Requests**: state-changing API calls carrying another site's `Origin` are refused (on top of `SameSite=Lax` cookies). Security headers (CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy, Permissions-Policy; HSTS when `APP_URL` is https) are set in `next.config.ts`; guest QR pages send no Referer so the token can't leak.
- **Rate limits** on sign-in and every guest endpoint (per IP, in memory: swap for Redis when running more than one instance). Rate-limit hits, invalid QR scans and refused cross-site requests are logged as `warn` events.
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
| 7. Hardening (+ staff management screen) | Done |

## Deployment

Any Node host works (Vercel, Render, Fly, a VM). Needs Node 20.19+ and PostgreSQL 15+ (managed, with automated backups / point-in-time recovery switched on).

1. **Environment** (set in the host, never committed):
   - `DATABASE_URL`: the production database (use the provider's pooled URL if it has one)
   - `SESSION_SECRET`: at least 32 random characters (`openssl rand -base64 48`). Changing it signs everyone out.
   - `APP_URL`: the public https URL, e.g. `https://order.yourhotel.com`. QR links are built from it, so set it **before** issuing QR codes.

   The server refuses to start in production if these are missing or weak.
2. **Build**: `npm ci && npm run build` (`postinstall` generates the Prisma client).
3. **Migrate** before (or as part of) each release: `npm run db:deploy`. Never run `db:migrate` or `db:reset` against production.
4. **Start**: `npm start` (or the platform's Next.js preset).
5. **First admin**: run the seed only for a demo. For a real hotel, create the hotel and the first admin once (e.g. adapt `prisma/seed.ts`), sign in, change the password from **Staff**, add the rest of the team there, then issue QR codes from **Tables & QR** and print them.
6. **Monitoring**:
   - Point an uptime check at `GET /api/health`: 200 `{"status":"ok"}`, or 503 if the database is unreachable.
   - Logs are one JSON object per line on stdout/stderr. Alert on `"level":"error"` (`request_error`, `unhandled_route_error`, `health_check_failed`, `config_invalid`), and watch `warn` events (`rate_limited`, `qr_invalid`, `cross_origin_refused`) for abuse. To add Sentry or similar, extend `onRequestError` in `src/instrumentation.ts`.
7. **Backups**: rely on the provider's automated backups, and also schedule `npm run db:backup` (e.g. nightly, `BACKUP_DIR` on mounted or synced storage) so a copy lives outside the provider. Dumps contain password hashes: keep them private. **Test a restore regularly** into a scratch database:
   ```bash
   createdb hotel_qr_restore_check
   TARGET_DATABASE_URL=postgresql://.../hotel_qr_restore_check npm run db:restore -- backups/<file>.dump
   DATABASE_URL=postgresql://.../hotel_qr_restore_check npx prisma migrate status
   ```
8. **Scaling note**: live updates are polling (every few seconds per open screen), and rate limits are per instance. For several instances, move the rate limiter to Redis; the rest is stateless.

## Not in this release

- Push updates (WebSocket/SSE): screens poll, which is fine at hotel scale.
- Online payment and bill splitting ("Request bill" notifies a waiter).
- Staff working at several hotels can't switch hotel in the UI (one membership is used at sign-in).
- "Forgot password" email (managers and admins change their own password on **Staff**; a manager resets anyone else's). Waiters and kitchen staff can't change their own password yet.
- Translations, printed kitchen tickets, reporting beyond the daily order summary.
