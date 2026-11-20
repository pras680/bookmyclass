# BookMyClass — Supabase backend

Schema, RLS, and RPC functions for project ref `kklomyxlcewefqmefiaw`. All migrations below have
already been applied (CLI access in this environment turned out to be authenticated — verified
directly against the live project). If you ever need to reapply from scratch on a fresh project:

```sh
cd /Users/prasannaganesan/git_repos/bookmyclass
supabase login
supabase link --project-ref <your-ref>
supabase db push
```

## What's applied
- `migrations/20260725052552_init_schema.sql` — tables: `profiles`, `courts`, `slots`,
  `recurring_rules`, `bookings`, `stringing_jobs` (+ the `handle_new_user` trigger that
  auto-creates a `profiles` row on signup, reading `role`/`full_name`/`phone` from signup metadata).
- `migrations/20260725052554_rls_policies.sql` — RLS: students see/edit only their own rows;
  the coach (via `is_coach()`) sees and manages everything.
- `migrations/20260725052555_seed_data.sql` — the 3 courts from the original mock data.
- `migrations/20260725064718_rpc_functions.sql` — `book_slot`, `cancel_booking`,
  `mark_booking_paid`, `mark_stringing_paid`: atomic, authorization-checked writes (see below).
- `migrations/20260725064811_enable_realtime.sql` — adds `slots`/`bookings`/`stringing_jobs` to
  the `supabase_realtime` publication so the iOS app gets live updates.
- `migrations/20260725095925_allow_read_coach_profile.sql` — lets any signed-in user read the
  coach's profile row specifically (needed to show "with Coach Mei" at student checkout).
- `migrations/20260725135430_lesson_availability.sql` — `blocked_hours` table + the
  `book_lesson_hours` RPC for hourly private-lesson availability.
- `migrations/20260725141210_booking_approval_notifications.sql` — bookings now require coach
  approval (`pending` → `confirmed`/`cancelled`); adds the `notifications` table + `approve_booking`
  / `reject_booking` RPCs.
- `migrations/20260730120000_push_tokens.sql` — `push_tokens` table + a trigger that forwards every
  new `notifications` row to the `send-push` Edge Function (see "Push notifications" below).
- `migrations/20260731085000_dependents_and_meeting_links.sql` — `dependents` table (a "book for my
  child" lightweight profile, no separate login) + `bookings.dependent_id`; `slots.meeting_link` and
  `profiles.default_meeting_link` columns (not used by any RPC/UI yet — added early since Phase 5's
  `_create_lesson_booking` helper already reads/writes them, ahead of the family-accounts and
  video-call features that will actually surface them).
- `migrations/20260731090000_reschedule_recurring_waitlist.sql` — Phase 5: `reschedule_booking` RPC;
  `book_lesson_hours`/`book_slot` refactored to share one internal `_create_lesson_booking` helper
  (also used by reschedule and the recurring-bookings job below, so there's exactly one place that
  resolves "the coach" and checks slot conflicts — see "Scaling to multi-coach" below); `recurring_rules`
  redesigned to store its own recipe instead of pointing at a slot template; `materialize_recurring_bookings()`
  + a daily `pg_cron` job that turns active rules into real bookings ~14 days ahead; `waitlist_entries`
  table + `join_waitlist` RPC + auto-promotion (`_promote_from_waitlist`, called from `cancel_booking`
  and `reject_booking`) when a clinic spot frees up.
- `migrations/20260801080000_lesson_location_text.sql` — private lessons take a free-form
  `location_text` (the student's own condo/sports-centre court) instead of a coach-managed `courts`
  row; `slots.court_id` is now nullable (still required for clinics), `_create_lesson_booking`/
  `book_lesson_hours`/`reschedule_booking` take `p_location_text` instead of `p_court_id`.
- `migrations/20260801081000_recurring_rules_court_optional.sql` — follow-up: `recurring_rules.court_id`
  also relaxed to nullable, for the same reason.

## Why RPC functions instead of direct table writes
The iOS app's booking/cancel/mark-paid actions call Postgres functions
(`supabase.rpc("book_slot", …)`) rather than inserting/updating tables directly:
- **`book_slot`** locks the slot row, checks capacity, increments `booked_count`, and inserts the
  booking — atomically, so two students booking the last spot at the same instant can't both
  succeed.
- **`cancel_booking`** flips status and decrements `booked_count` together, and checks the caller
  is either the booking's own student or the coach.
- **`mark_booking_paid`** / **`mark_stringing_paid`** are coach-only — they check `is_coach()`
  *inside the function*, closing a gap plain RLS left open (a student could otherwise call the
  REST API directly and flip their own `paid` flag, bypassing the app UI).

Direct table access is still governed by the RLS policies for reads and for the simpler writes
(e.g. inserting a stringing job).

## Coach account
This is a single-coach app; the iOS sign-up screen only creates **student** accounts. To create
the one coach account:
1. Supabase Dashboard → Authentication → Users → **Add user**.
2. Set email/password, and under user metadata add: `{"role": "coach", "full_name": "Coach Mei"}`.
3. The `handle_new_user` trigger creates the matching `profiles` row automatically with
   `role = 'coach'`.

## Push notifications
Supabase has no built-in push sender, so `notifications` inserts are forwarded (via a
Postgres trigger using `pg_net`) to a Supabase Edge Function, `functions/send-push`, which calls
APNs directly with an APNs Auth Key (`.p8`, ES256).

**One-time setup:**
1. **Apple Developer portal** → Certificates, Identifiers & Profiles → Keys → create an APNs Auth
   Key. Note the Key ID and your Team ID, and download the `.p8` file (only downloadable once).
2. **Deploy the function**: `supabase functions deploy send-push`.
3. **Set function secrets**:
   ```sh
   supabase secrets set APNS_KEY_ID=<key id>
   supabase secrets set APNS_TEAM_ID=<team id>
   supabase secrets set APNS_PRIVATE_KEY="$(cat AuthKey_XXXXXXXXXX.p8)"
   supabase secrets set APNS_TOPIC=com.bookmyclass.app
   supabase secrets set APNS_ENVIRONMENT=sandbox   # "production" for a Release/TestFlight/App Store build
   ```
4. **Point the trigger at the deployed function** — the trigger reads the function URL and a
   service-role key from Supabase Vault (Dashboard → Project Settings → Vault, or SQL):
   ```sql
   select vault.create_secret('https://kklomyxlcewefqmefiaw.supabase.co/functions/v1/send-push', 'send_push_function_url');
   select vault.create_secret('<service-role-key>', 'supabase_service_role_key');
   ```
   Until these two Vault secrets are set, `notify_push()` silently no-ops (the in-app
   `notifications` row still gets written either way — push is additive, not a dependency of the
   booking flow).

## Reschedule, recurring bookings, and waitlists (Phase 5)
- **Reschedule** — `reschedule_booking(p_booking_id, p_date, p_start_hour, p_num_hours)`, lesson
  bookings only. Cancels the old slot claim and creates a fresh `pending` booking at the new time
  (via `_create_lesson_booking`) rather than silently moving the existing approval, so the coach
  reviews the new time the same way any other request is reviewed. Same 24h-before-start protection
  as `cancel_booking`, checked server-side.
- **Recurring bookings** — a student's "Make it weekly" checkbox inserts a `recurring_rules` row
  directly (RLS already allows a student to insert/delete their own; no RPC needed). A `pg_cron` job
  (`materialize-recurring-bookings`, daily at 03:00 UTC) calls `materialize_recurring_bookings()`,
  which turns every active rule into a real `pending` booking ~14 days ahead, skipping (not failing)
  if that hour's since become blocked/booked. Confirm the job is registered and active:
  ```sh
  supabase db query --linked "select jobname, schedule, active from cron.job;"
  ```
  If `create extension pg_cron` fails on a fresh project (some plans restrict extension creation to
  the Dashboard), enable **pg_cron** once via Dashboard → Database → Extensions, then re-run just the
  `create extension`/`cron.schedule` statements from the migration.
- **Waitlists** — clinics (group slots) only, not private lessons. `join_waitlist(p_slot_id)` requires
  the slot to actually be full. When a spot frees up via `cancel_booking` or `reject_booking`, the
  earliest waitlist entry is auto-promoted to a `pending` booking (`_promote_from_waitlist`) and
  removed from the waitlist — both the promoted student and the coach get a notification.

## Lesson locations
Private lessons happen wherever the student is (a condo court, a sports-centre court) — not a venue
the coach controls, unlike clinics. Students type a free-form `location_text` at booking time
(`book_lesson_hours`/`reschedule_booking`'s `p_location_text`, required and non-blank — enforced in
`_create_lesson_booking`, not just the UI). `slots.court_id` is `null` for every lesson slot now;
clinics are unaffected and still use the coach-managed `courts` table via `court_id`.

## Scaling to multi-coach later
Every new Phase 5 table already carries (or is reachable from) a `coach_id` at the row level
(`slots.coach_id`, and `waitlist_entries`/`recurring_rules` reach it via their slot/court) — the one
place "the coach" is still resolved implicitly is inside `_create_lesson_booking`
(`select id from profiles where role = 'coach' limit 1`), and it's resolved in exactly that one
place now, not duplicated across `book_lesson_hours`, `reschedule_booking`, and the recurring job
individually. Moving to multi-coach later means: (1) rewriting the blanket `is_coach()` RLS policies
(pre-existing, not introduced by Phase 5) to be scoped to `coach_id = auth.uid()` instead of "any
coach sees everything," across a few more tables now than before Phase 5; (2) adding a `p_coach_id`
parameter to that one helper function, sourced from a "pick your coach" step that doesn't exist yet
in the booking UI; (3) moving the hardcoded `v_hourly_rate := 80` to a per-coach column. None of that
is harder because Phase 5 exists — it's the same migration, touching a few more tables.

## Optional: seed demo data
`seed_test_data.sql` loads a full set of current-week demo data (lessons across every payment
state, clinics, package use, stringing jobs, blocked hours) for the existing test accounts via the
real RPCs — see CLAUDE.md §11. The older template below predates multi-coach/payment status:

`seed_after_signup.sql` is a template (not a migration) for adding a couple of demo
slots/bookings/a stringing job once you have real coach + student user ids — see the comments at
the top of that file. With the iOS app's Coach → Schedule "Add Slot" flow now available, this is
mostly superseded by just creating slots from the app.

## Schema summary
| Table | Key columns | RLS |
|---|---|---|
| `profiles` | `id` (= `auth.users.id`), `role` (student/coach), `full_name`, `phone` | own row; coach reads all; anyone reads the coach's row |
| `courts` | `name`, `address` | any signed-in user reads; coach writes |
| `slots` | `coach_id`, `court_id` (nullable — clinics only), `location_text` (nullable — lessons only), `date`, `start_time`/`end_time`, `type`, `capacity`, `booked_count`, `price` | any signed-in user reads; coach writes (or via `book_slot`/lesson RPCs for `booked_count`) |
| `bookings` | `student_id`, `slot_id`, `status`, `price`, `paid`, `paid_at`, `confirmed_by`, `dependent_id` | own rows; coach all; writes normally go through RPCs |
| `recurring_rules` | `student_id`, `day_of_week`, `start_hour`, `num_hours`, `court_id` (nullable), `location_text`, `active` | own rows; coach all; materialized into bookings by a daily `pg_cron` job |
| `stringing_jobs` | `student_id`, `racket`, `string_type`, `tension`, `status`, `price`, `paid` | own rows; coach all |
| `blocked_hours` | `coach_id`, `date`, `start_hour` | any signed-in user reads; coach writes |
| `notifications` | `user_id`, `type`, `title`, `body`, `booking_id`, `read` | own rows only; rows are created only by `SECURITY DEFINER` RPCs, never inserted directly |
| `push_tokens` | `user_id`, `device_token`, `platform` | own rows only (all operations); read by the `send-push` Edge Function via the service-role key |
| `dependents` | `parent_id`, `full_name` | own rows (parent); coach reads all |
| `waitlist_entries` | `slot_id`, `student_id`, `dependent_id` | own rows; coach reads all; rows only ever created via `join_waitlist` / removed via `_promote_from_waitlist` |

## Verifying state directly
```sh
supabase db query --linked "select table_name from information_schema.tables where table_schema = 'public' order by table_name;"
supabase db query --linked "select routine_name from information_schema.routines where routine_schema='public' order by routine_name;"
supabase db query --linked "select schemaname, tablename from pg_publication_tables where pubname = 'supabase_realtime';"
```
