# BookMyClass — Implementation Reference

**This file must be kept up to date.** Whenever a migration, RPC, RLS policy,
business rule, or frontend data-flow changes, update the relevant section
below in the same change. This is the single source of truth for *why* the
system works the way it does — the code is the source of truth for *what*
it currently does; keep both in sync.

## 1. What this is

A tennis coaching app: students book private lessons and group clinics,
request racket stringing, buy prepaid hour packages, and pay via Singapore
PayNow. Coaches manage their schedule, approve requests, and confirm
payments. Multi-coach: each coach has their own students, schedule, courts,
and package catalog, fully isolated from other coaches.

## 2. Repo layout

```
supabase/            Postgres schema, RLS, RPCs — the actual source of truth
  migrations/*.sql    Applied in filename/timestamp order via `supabase db push`
  tests/integration.sql  DB integration suite (always rolled back) — see §11
  seed_test_data.sql  Demo data for the existing test accounts — see §11
  e2e_reset.sql       Wipes only the e2e accounts' data (run before every e2e spec)
scripts/test-db.sh    Runs supabase/tests/integration.sql against the linked project
scripts/e2e-accounts.sh  Creates/resets the dedicated e2e accounts (writes git-ignored .env.e2e)
packages/shared/      TypeScript types + pure business logic, shared by web
  src/types.ts         DB row shapes (snake_case — matches Postgres columns exactly)
  src/business.ts      Pure functions: date/week math, availability, payment-state helpers
  src/rpc.ts           Typed param/return shapes for every Postgres RPC
  src/paynow.ts        PayNow SGQR payload builder (ported from iOS's PayNowQRBuilder.swift)
web/                  React + TypeScript + Vite app (the actively developed client)
  src/state/AppStore.tsx   Single React context — every screen reads/writes through this, never `supabase` directly
  src/screens/{coach,student}/*.tsx   Per-role screens; shared-content screens live in src/screens/ directly (e.g. StringingScreen.tsx)
  e2e/                 Playwright: modules/ (one per area), features/ (one per feature), journeys/ (start-to-finish), support/ (fixtures, API arrange, db helpers)
ios/                  Native SwiftUI app — NOT actively maintained this phase (see §9)
claude-design/        Claude Design handoff bundle — the current visual design source of truth
```

Monorepo managed via npm workspaces (`packages/*`, `web`). Root `package.json`
has `web:dev`/`web:build`/`web:typecheck`/`shared:typecheck` scripts.

## 3. Data model

All tables live in `public`. Every coach-owned table carries a denormalized
`coach_id` (see §5) — set by a trigger, never trusted from client input.

| Table | Purpose | Key columns beyond the obvious |
|---|---|---|
| `profiles` | One row per `auth.users` row (auto-created by `handle_new_user()` trigger) | `role` (student/coach), `coach_id` (student's linked coach, null for coach rows), `invite_code` (coach's own signup code, unique), `paynow_mobile_number` (coach only), `hourly_rate` (coach only, numeric — prices lessons, see §4), rich profile fields (bio/specialty/certifications/skill_level/racquet/emergency_contact/birthday/preferred_locations) |
| `courts` | Coach-owned venue list, used by clinics only (lessons use free-text `location_text`) | `coach_id` nullable (only table where it is — see §5) |
| `slots` | A bookable time block. Created explicitly by the coach for clinics; created on-demand by `_create_lesson_booking` for lessons (one slot per lesson booking, `capacity=1`) | `type` (lesson/clinic), `capacity`/`booked_count`, `location_text` (lessons) vs `court_id` (clinics), `meeting_link`, `cancelled_at` (clinics, set by `cancel_clinic`). **Students read only their coach's clinics + their own lesson slots** (other students' `location_text` is private) |
| `bookings` | A student's claim on a slot | `status` (pending→confirmed, or →cancelled/completed), `payment_status` (see §6), `package_id`/`package_hours_consumed`/`package_refund_status` (see §7), `cancelled_at`/`cancelled_by` (dashboard metric, set only by `cancel_booking`/`reject_booking`, never by a reschedule), `rescheduled_from` (on a reschedule request → the original) / `reschedule_status` (on the original: pending/declined, see §4) |
| `blocked_hours` | Coach manually marks an hour unavailable (no booking row created) | unique `(coach_id, date, start_hour)` |
| `recurring_rules` | "Make it weekly" — materialized into real bookings by a daily cron | `day_of_week` (0=Sun, Postgres `dow` convention), pinned `coach_id` (never re-derived at materialization time) |
| `waitlist_entries` | Student waiting for a full clinic spot | promoted automatically on cancellation via `_promote_from_waitlist` |
| `stringing_jobs` | Racket stringing request, not tied to a slot | `status` (queued→in_progress→ready→picked_up), `payment_status` (same state machine as bookings) |
| `package_plans` | Coach's catalog of prepaid-hour offerings (e.g. "8 sessions / $600") | |
| `package_plans` purchases → `student_packages` | A student's purchased instance | denormalized snapshot of plan name/hours/price at purchase time; `remaining_hours` depletes as lessons are booked against it |
| `notifications` | Generic per-user inbox | `type` enum, `booking_id` nullable |
| `dependents` | "Book for my child" — a named profile with no login, owned by a parent | bookings still belong to the parent (`student_id`), `dependent_id` just records who it's for |
| `push_tokens` | Device tokens for push notifications (iOS) | |

## 4. Booking system

- **Private lessons**: no pre-created slots. Availability is *computed*:
  every hour in `BOOKABLE_HOUR_RANGE` (8am–10pm) is open by default, minus
  any hour covered by a pending/confirmed lesson booking, any of the
  coach's clinic slots (any overlap — an 18:00–19:30 clinic takes the 7 PM
  hour), or a `blocked_hours` row. A student can't read classmates'
  bookings or lesson slots, so the web grid gets every occupied lesson
  time from **`coach_busy_hours(from, to)`** (times only; `booking_id` set
  only for the caller's own rows, so a reschedule can free its own hours)
  — `AppStore.busyHours`, merged in via `busyHoursAsOccupancy`. Schedule
  data is fetched for the visible month **widened to today+15 days**, so a
  day-chip window crossing a month end still has clinics/blocked hours.
  A student picks one or more **contiguous** hours;
  `book_lesson_hours` → `_create_lesson_booking` creates the `slots` row
  on demand and the booking in one transaction (advisory-locked per
  `(coach_id, date)` to prevent double-booking races).
- **Lesson pricing**: `hours × the coach's own profiles.hourly_rate`,
  falling back to $80 (`LESSON_HOURLY_RATE`) while it's null — computed in
  `_create_lesson_booking`, mirrored by `AppStore.lessonHourlyRate` for the
  quoted price. A rate change only affects new requests.
- **Clinics**: coach pre-creates the slot explicitly (capacity, price,
  court) — web: "+ Add clinic" on the coach Schedule tab
  (`CreateClinicDialog`, can add a new court inline). **Lessons and
  clinics never overlap**: `_create_lesson_booking` refuses a lesson over
  a clinic, and the `_check_clinic_overlap` slots trigger refuses a clinic
  over a pending/confirmed lesson or another clinic (same advisory lock
  key as lesson booking, so the two checks can't race). Blocked hours
  don't stop a clinic — the coach blocked them. **Edit**: `update_clinic`
  (capacity can't drop below `booked_count`; booked students notified if
  date/time/court changes; extra capacity promotes from the waitlist).
  **Cancel**: `cancel_clinic` cancels every booking (counted as
  cancellations, notifies each student, payments settled offline),
  clears the waitlist and sets `slots.cancelled_at`; a never-booked
  clinic is just deleted. Cancelled clinics block nothing and can't be
  booked/waitlisted. Students `book_slot` (direct join) or `join_waitlist` if full;
  `_promote_from_waitlist` fills a freed spot automatically on cancellation.
- **Approval**: every booking starts `pending`; the coach `approve_booking`s
  or `reject_booking`s it. `reject_booking` and student-initiated
  `cancel_booking` both free the slot and set `cancelled_at`/`cancelled_by`.
- **24-hour cancellation rule**: a `pending` booking can always be
  withdrawn. A `confirmed` one can be cancelled free of charge until 24h
  before the session starts — enforced server-side in both `cancel_booking`
  and `reschedule_booking` (students only; the coach can always cancel),
  mirrored client-side by `isBookingCancellable`. Slot `date`/`start_time`
  are Singapore wall-clock time, so the server computes the window
  `at time zone 'Asia/Singapore'` (not the DB's UTC). `cancel_booking` also
  refuses an already-cancelled/completed booking (re-cancelling used to
  double-refund package hours).
- **Reschedule** (`reschedule_booking`, web `RescheduleSheet`): lesson
  bookings only (clinics: cancel and rebook). Same 24h window as
  cancellation. Pins to the original's `coach_id`.
  - **Confirmed** booking → a *request*: a new pending booking with
    `rescheduled_from` = the original, which **stays confirmed** (flagged
    `reschedule_status = 'pending'`; its hours stay held — the new time
    may overlap them, via `_create_lesson_booking`'s `p_ignore_booking_id`).
    One open request per original (partial unique index); proposing again
    replaces it. **Approve** → original cancelled (no `cancelled_at` —
    not a cancellation metric), its package hours refunded, a
    self-reported/paid per-session payment carried to the new booking.
    **Decline** → original kept, `reschedule_status = 'declined'`; the
    student either keeps it (`dismiss_reschedule_decline`) or cancels it —
    **free even inside 24h**, since the request was made in time
    (`cancel_booking` and `isBookingCancellable` both waive the window;
    a package refund still goes through coach approval as usual). The
    student withdrawing a request (`cancel_booking` on it) leaves the
    original untouched.
  - **Pending** booking → nothing approved to protect, so it's moved
    directly (old one cancelled, new pending one created).
  - Package-funded: the request holds its own hours from the same
    package while pending (so the package needs enough free hours —
    the sheet caps the length), refunded on decline/withdraw.
- **Completion**: `complete_past_bookings()` (hourly `pg_cron`,
  `complete-past-bookings`) moves `confirmed` bookings whose slot has
  ended (Singapore time) to `completed`. Unapproved `pending` ones are
  left alone. Anything listing "this week's/today's sessions" must treat
  `completed` like `confirmed` (`hourOccupancy` does).
- **Recurring bookings**: `materialize_recurring_bookings()` (daily cron,
  `pg_cron`) walks every active `recurring_rules` row and ensures a
  booking exists ~14 days out, using the rule's own pinned `coach_id`.
  Skips (doesn't fail the whole run) if that slot's already taken/blocked.
  Web: "Repeat every <weekday>" on the booking form inserts one rule per
  contiguous run (students write `recurring_rules` directly under RLS);
  "Weekly bookings" lists them with "Stop repeating" (deletes the rule,
  leaves already-requested lessons). `_guard_recurring_rule_update` pins
  `coach_id`/`student_id` after insert (else a student could repoint a
  rule at another coach's calendar); check constraints keep hours
  bookable and require a location.
- **Waitlist (web)**: a full clinic offers "Join waitlist"; "On waitlist"
  + "Leave waitlist" (students delete their own entry directly); "You're
  in" when already booked. Coach clinic cards show "N waiting".
- **Booking for a family member**: Profile -> "Family members"
  (`dependents`, written directly under RLS); "Who's playing?" on the
  booking form passes `p_dependent_id` to `book_lesson_hours`/`book_slot`/
  `join_waitlist`. Bookings embed `dependent:dependents(full_name)`; both
  sides see "For <name>". A member with bookings/waitlist entries can't be
  deleted (FK) — the UI says so.
- **Courts (coach Profile)**: add/rename/remove; a court a clinic uses
  can't be removed (FK) — rename instead.
- **Video-call link**: coach Profile `default_meeting_link` (must be
  `https://`) is copied onto new lesson slots by `_create_lesson_booking`;
  students get a "Join video call" link on the lesson card.

## 5. Multi-coach model

Added because the app originally hard-assumed exactly one coach
(`select id from profiles where role='coach' limit 1` everywhere). Now:

- **`profiles.coach_id`** (nullable, self-referencing FK) is the single
  source of truth for "which coach does this student belong to." Null for
  coach rows and for a student not yet linked. One coach per student — no
  join table (not needed; nothing in the product implies multi-coach
  students).
- **`public.my_coach_id()`** (`security definer stable`) resolves the
  relevant coach for the calling user: their own id if they're a coach,
  else their `profiles.coach_id`. Every RLS policy and RPC that needs "the
  coach for this request" uses this instead of ad hoc joins.
- **Denormalized `coach_id`** on every coach-owned table (`bookings`,
  `stringing_jobs`, `recurring_rules`, `waitlist_entries`,
  `student_packages`, `courts`) — filled by `BEFORE INSERT` triggers that
  **unconditionally overwrite** whatever the client sent (`_set_booking_coach_id`
  and siblings in `20260822000924_multi_coach_triggers.sql`). Never trust
  a client-supplied `coach_id`.
  - `bookings`/`waitlist_entries`: derived from the slot.
  - `stringing_jobs`/`recurring_rules`: derived from the requesting
    student's own `profiles.coach_id` (raises "not linked to a coach yet"
    if null).
  - `student_packages`: derived from the plan being purchased, or the
    acting coach if a coach sets one up directly — cross-checked against
    the student's own coach link either way.
  - `courts`: derived from the acting coach.
  - **Exception: `courts.coach_id` is nullable** (not the others) — a
    fresh/empty project's seed courts have no coach to backfill to yet,
    and making it `NOT NULL` would break `supabase db push` on a clean
    project.
- **RLS**: every policy scopes to `coach_id = auth.uid()` (coach side) or
  `student_id = auth.uid() or (is_coach() and coach_id = auth.uid())`
  (student/coach shared read). Blanket "any authenticated user can read"
  policies were all dropped, not just supplemented — Postgres OR-combines
  multiple permissive policies on the same command, so leaving an old
  blanket one in place would silently defeat a new scoped one.
- **No direct client writes to payment-bearing rows**
  (`20261120061134_…`): `bookings` has no INSERT/UPDATE policy at all
  (every write is an RPC), students can't INSERT `student_packages`
  (only `purchase_package`), only the job's coach can UPDATE
  `stringing_jobs`, and `_guard_stringing_job_insert` forces a student's
  insert to `queued`/`unpaid`/$45. Before this a student could mark their
  own bookings paid or grant themselves a paid package via PostgREST.
  Internal helpers (`_create_lesson_booking`, `_promote_from_waitlist`,
  `_withdraw_reschedule_request`, `materialize_recurring_bookings`,
  `complete_past_bookings`) have
  EXECUTE revoked from `public`/`anon`/`authenticated` — Postgres grants
  EXECUTE to PUBLIC by default, so **revoke on every new internal
  SECURITY DEFINER function** (and re-revoke after a drop/create).
- **RPC ownership checks**: every coach-only `SECURITY DEFINER` RPC
  (`approve_booking`, `reject_booking`, `mark_booking_paid`,
  `mark_stringing_paid`, `confirm_package_paid`, `approve_package_refund`,
  `reject_package_refund`, `cancel_booking`'s coach branch) requires
  `coach_id = auth.uid()` in its own `WHERE`/check — `SECURITY DEFINER`
  functions bypass RLS, so `is_coach()` alone doesn't stop Coach B from
  acting on Coach A's rows by id.
- **`_create_lesson_booking`** takes an optional `p_coach_id` — used by
  `reschedule_booking`/`materialize_recurring_bookings` to pin to a
  specific coach rather than re-deriving from the student (see §4). Also
  guards that a package used to pay only works with its *own* coach
  (`v_package.coach_id = v_coach_id`).
- **Signup**: a student must supply a valid coach `invite_code`
  (`profiles.invite_code`, format `COACH-XXXX`) to sign up —
  `handle_new_user()` validates it and sets `coach_id` in the same
  transaction; an invalid code raises `INVALID_INVITE_CODE` and aborts the
  whole signup (no orphaned `auth.users` row). **Soft fallback**: a
  missing code links to the sole coach while exactly one exists in the
  system (keeps the iOS app, which doesn't send a code yet, working — see
  §9), and starts hard-failing the instant a 2nd coach is created — **which
  is now the case** (the e2e coach), so no-code signups (iOS only) fail.
  `lookup_invite_code(p_code)` (granted to `anon`) lets the client
  pre-validate before calling `signUp`, since GoTrue doesn't reliably
  surface a trigger's raised message to the caller.
- **`_guard_profile_privileged_columns`** trigger blocks a client from
  changing their own `role`/`coach_id`/`invite_code` via a normal profile
  update (closes a privilege-escalation hole now that `coach_id` is
  load-bearing everywhere). Bypassed for `service_role` (admin scripts).
- Coach self-signup (sending `role: 'coach'` in signup metadata) is
  **still possible** and deliberately not hardened — a pre-existing,
  orthogonal loose end, not a multi-coach regression. Coach accounts are
  provisioned by an admin running SQL directly (see `supabase/README.md`).

## 6. Payment state machine

One state machine, reused identically across **`bookings`**,
**`stringing_jobs`**, and **`student_packages`** (`payment_status` column
on all three): `unpaid → awaiting_confirmation → paid`, or
`unpaid | awaiting_confirmation → cancelled`. PayNow has no verification
API, so this is always a manual-reconciliation flow:

1. Student sees the coach's PayNow QR (`PayNowQR`/`PayNowSheet` on web,
   built from `payNowStaticPayload(coach.paynow_mobile_number)` —
   **never** the old hardcoded placeholder; render "not set up yet" if
   null rather than showing a QR for the wrong account).
2. Student self-reports via `mark_payment_awaiting` /
   `mark_stringing_payment_awaiting` / `mark_package_payment_awaiting` →
   `awaiting_confirmation`, notifies the coach.
3. Coach confirms via `mark_booking_paid` / `mark_stringing_paid` /
   `confirm_package_paid` → `paid`, `paid`/`paid_at`/`confirmed_by` set.
   Coach can confirm directly from `unpaid` too (noticed it in their bank
   app without waiting for step 2).
4. Student can instead flag "this didn't happen" via `cancel_payment` /
   `cancel_stringing_payment` / `cancel_package_purchase` →`cancelled`.

`isSessionOver` (business.ts) gates when a booking's payment actions
become visible on the student's Payments screen: `status` confirmed/
completed **and** the slot's end time has passed — a session isn't "due"
until it's actually happened.

## 7. Package hours

Students prepay for a block of lesson hours instead of paying per
session (`supabase/migrations/20260821161138_package_hours.sql`).

- Coach defines **`package_plans`** (name/hours/price); students
  **`purchase_package`** an instance (`student_packages`, denormalized
  snapshot), then go through the same payment state machine as §6.
- **Consumption is immediate at booking time**, not at completion: booking
  a lesson with `p_package_id` deducts `num_hours` from
  `remaining_hours` right away and prices that booking at **$0**
  (`payment_status` set straight to `'paid'` — nothing left to collect).
  Scoped to **private lessons only** — clinics have a fixed
  capacity/price model that doesn't map onto hour consumption.
- **Cancellation is asymmetric by who does it**:
  - Student withdraws a still-*pending* (not yet coach-approved) request,
    or the **coach** cancels it themselves → hour refunds immediately,
    no approval needed.
  - Student cancels an already-***confirmed*** package booking → does
    **not** auto-refund. Sets `package_refund_status = 'pending'` and
    notifies the coach, who must `approve_package_refund` (hour credited
    back) or `reject_package_refund` (hour stays spent — the
    late-cancellation/no-show case).
- A package can only pay for a session with its **own** coach
  (`_create_lesson_booking` checks `package.coach_id = resolved coach_id`)
  — defense in depth for if a "switch coach" feature is ever added.

## 8. Design system

Visual source of truth: `claude-design/project/BookMyClass App.dc.html`
(Claude Design handoff). Indigo/orange palette, Space Grotesk (headings) +
Manrope (body), 8–20px radii depending on element — see
`web/src/styles/design-system.css` (tokens) and `shell.css` (app-specific
chrome: topbar, bottomnav, slot grid, day chips, dialogs).

Known, deliberate deviations from the mock (don't "fix" these back toward
the mock without re-reading why):
- Booking a lesson requires a location text field (mock has none —
  `book_lesson_hours` requires it server-side).
- Multi-hour slot selection submits **one booking per contiguous run**
  (`contiguousRuns`: 9, 10 and 2 PM -> a 2-hour lesson at 9 and a
  1-hour one at 2 PM) — the mock allows arbitrary multi-select; the real
  RPC takes one contiguous start + count.
- Group clinics and "your upcoming/past sessions" (with cancel) are kept
  as sections on the Schedule tab — not in the mock, but dropping them
  would be a functional regression.
- The mock's topbar role-switch pill (for demoing both roles in one
  prototype) is dropped — role comes from the signed-in account in the
  real app, not a toggle.
- Stringing status keeps the real 4-step workflow
  (queued→in_progress→ready→picked_up) instead of the mock's simplified
  pending/completed pair.

## 9. Web app structure

- **Tabs** (`RootShell.tsx`, same set for both roles): **Home** (default
  landing — dashboard, see below), **Schedule**, **Stringing**,
  **Payments**, **Profile**. Each renders a Coach or Student variant.
- **`AppStore.tsx`** is the single React context every screen reads/
  writes through. Once RLS is correctly scoped, most fetches need **no**
  client-side coach filtering — PostgREST only ever returns what the
  policy admits. The one real exception is `fetchCoachProfile`, which is
  a *selection* problem (which specific coach), not a scoping one.
- **Home dashboard** (`screens/{coach,student}/HomeScreen.tsx`):
  - Coach: "this week" (Sunday–Saturday, **not** a rolling 7 days) —
    utilization (`computeWeekUtilization`: booked hours ÷ (bookable hours
    − blocked hours); `null`/"—" if the whole week is blocked, never
    `NaN`), cancellations (`cancelled_at` in range — counts *when
    cancelled*, not when the session was scheduled), earnings (`paid_at`
    in range, summed across bookings + stringing + packages).
  - Student: remaining package hours, a 7-day "your sessions" strip
    (labelled as such, not "available" — a student's own bookings are all
    RLS lets them see, not the coach's true open availability), next-up
    and recent (past 3) sessions.
  - Dashboard data (`weekStart`/`weekSlots`/`weekBlockedHours`/
    `loadWeek`) is deliberately **independent of `visibleMonth`** (the
    Schedule tab's own state) so browsing to a different month can't
    affect the dashboard, and a week spanning two months works correctly.
  - `hourAvailability` (past-check + occupancy) vs. `hourOccupancy`
    (occupancy only, no past-check) are split in `business.ts`
    specifically so weekly utilization can tally already-elapsed hours in
    the current week instead of every one reporting "past".

## 10. iOS app — not actively maintained this phase

The native SwiftUI app (`ios/`) reflects an earlier single-coach state of
the product and has **not** been updated for: multi-coach (still does
`role='coach' limit 1`), the payment self-report/cancel flow, package
hours (doesn't exist there at all), the Claude Design visual redesign, or
per-coach PayNow. Don't assume iOS behavior matches web — check the
actual Swift source before claiming parity. If iOS work resumes, it needs
(in rough priority order): send `invite_code` at signup (will hard-fail
the moment a 2nd coach exists otherwise), fix `fetchCoachProfile`, add a
`paynowMobileNumber` field, decide on package hours/redesign scope.

## 11. Working conventions

- **Migrations**: `supabase migration new <name>`, then `supabase db push
  --dry-run` before `supabase db push` (this project has no local
  Docker/Supabase stack available in this environment — verification
  happens against the live project directly, carefully). Prefer additive
  changes; when rewriting an RPC/policy, `drop`/`create or replace`
  explicitly rather than leaving old versions to coexist.
- **RLS changes are high-risk**: always `drop policy` the old one, don't
  just add a new one alongside it (see §5's OR-combination note). After
  any RLS/RPC change touching authorization, verify with genuinely
  isolated test accounts (create real second coach/student accounts with
  real passwords, sign in for real JWTs, test, then delete them) rather
  than assuming the SQL is correct.
- **Commit and push after every change** to this repo, without waiting to
  be asked — the web app is deployed via Vercel connected to this GitHub
  repo, and pushing to `main` is what triggers a redeploy the user can
  view live.
- **Tests** — run both before pushing anything touching business logic,
  RPCs, triggers or RLS:
  - `npm test` — vitest unit tests for `packages/shared` (`*.test.ts`
    next to the source; time-dependent helpers pin "now" with fake timers).
  - `npm run test:db` — `supabase/tests/integration.sql` against the
    linked project. `scripts/test-db.sh supabase/migrations/<new>.sql`
    applies an *unpushed* migration first in the same rolled-back
    transaction — run that before `supabase db push`. Runs in one transaction that **always ends in
    ROLLBACK**: it inserts throwaway coaches/students into `auth.users`
    (firing the real `handle_new_user`), then impersonates each via
    `request.jwt.claims` + `set local role authenticated`, so RLS and
    `auth.uid()` behave exactly as for a real client. Covers signup/invite
    codes, profile guard, lesson rules, RLS isolation, cross-coach
    ownership checks, payment state machine, reschedule/cancel, package
    hours/refunds, clinics/waitlist, stringing, recurring rules. When
    adding an RPC or policy, add checks here. Needs the CLI to be able
    to write `~/.supabase` (fails inside a restrictive sandbox).
  - `npm run test:e2e` — Playwright against the real web app (Vite on
    :5174) **and the live Supabase project**, signed in as dedicated
    accounts `e2e-coach@ / e2e-student-1@ / e2e-student-2@e2e.bookmyclass.test`
    (create/reset with `scripts/e2e-accounts.sh`; passwords in git-ignored
    `.env.e2e`). Each spec's `beforeAll` runs `supabase/e2e_reset.sql`,
    which deletes **only** those accounts' rows — demo data is never
    touched. Global setup signs each role in through the real login form
    and saves the session (`web/e2e/.auth/`, git-ignored). Tests arrange
    state through the real RPCs as those users (`e2e/support/api.ts`
    `arrange.*`); SQL (`e2e/support/db.ts`) is used only to move a session
    into the past/next 24h or run the completion job. Browser runs in
    `Asia/Singapore`. Layout: `e2e/modules/` (auth, navigation,
    availability, stringing, profile, home, API security),
    `e2e/features/` (lesson booking, clinics, reschedule, payments,
    packages, waitlist, weekly bookings, family/courts/video links), `e2e/journeys/full-season.spec.ts` (one start-to-finish run
    with coach + 2 students, incl. a child booked into a clinic, the
    waitlist and video links). **Every UI change ships with e2e coverage**:
    add to the matching module/feature spec, and extend the journey when
    a new step belongs in the main flow. Gotchas: wait for a save to land
    (e.g. its button disappears) before reloading/navigating; wait for
    data, not just the page (`toHaveCount(n)`), before counting rows.
    Needs network + local port binding + the Supabase CLI (runs outside a
    restrictive sandbox).
  - Also `npm run shared:typecheck` / `web:typecheck` / `web:build`.
- **Test data**: `supabase/seed_test_data.sql` loads demo data (dated
  relative to `current_date`) for `coach1@email.com`,
  `student1-1@email.com`, `student2-1@email.com`, going through the real
  RPCs as each user (same impersonation trick). Skips itself if its
  "Starter 4-Pack" plan already exists. `supabase db query --linked -f
  supabase/seed_test_data.sql`.
- **Update this file** whenever the logic it documents changes.
