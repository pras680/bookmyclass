# BookMyClass — iOS (SwiftUI)

Native SwiftUI implementation of the design in the repo root [`README.md`](../README.md) and
`BookMyClass Modernist.dc.html`. Backed by a real Supabase project (schema in
[`../supabase/`](../supabase/README.md)) — real auth, real database, Realtime updates. No more
mock data.

## Requirements
- Xcode 15+ (full Xcode, not just Command Line Tools).
- [XcodeGen](https://github.com/yonaskolb/XcodeGen) (`brew install xcodegen`) — the `.xcodeproj`
  isn't checked in; it's generated from `project.yml`.
- Internet access on first build, so Xcode can resolve the `supabase-swift` Swift Package.

## Getting started
```sh
cd ios/BookMyClass
xcodegen generate
open BookMyClass.xcodeproj
```
Build and run the `BookMyClass` scheme on an iPhone simulator (iOS 17+). First launch shows a
sign-in/sign-up screen (Supabase Auth, email + password).

## Structure
```
Sources/BookMyClass/
  App.swift                  — @main entry point; gates on password-recovery / session / biometric
                                 lock / profile-loaded state (recovery screen, Auth screen,
                                 BiometricGateView, or RootView)
  DesignSystem/               — Modernist tokens (Tokens.swift), components (Components.swift),
                                 custom flat month-calendar (CalendarView.swift)
  Models/Models.swift         — Codable models mirroring the DB schema (Profile, Court, Slot,
                                 Booking, StringingJob) — snake_case columns auto-map to camelCase
  State/AppStore.swift        — single ObservableObject: auth, all Supabase queries/RPC calls,
                                 Realtime subscriptions. Screens never call `supabase` directly.
  Screens/Auth/                — sign in / student sign-up, password reset, biometric lock screen
  Screens/Student/             — Book (calendar-driven, free-form location field with suggestions,
                                 "Make it weekly", waitlist join/leave on full clinics), Bookings
                                 (+ Reschedule), RescheduleBookingView, Stringing, Profile (Security
                                 card + "Weekly bookings" management)
  Screens/Coach/                — Overview (Quote of the Day + SG sports news scroll), Schedule
                                 (calendar + Add Slot + Block Days multi-day picker), Approvals,
                                 Payments, Reports, Settings (Security card)
  Screens/Coach/SGSportsNewsScroll.swift — "Trending in SG sports" horizontal headline scroll on Overview
  Screens/Shared/               — Confirm & Pay checkout (PayNow QR placeholder),
                                 SecuritySettingsCard (shared between Profile and Coach Settings),
                                 LocationField (free-form location input + past-location suggestion
                                 chips) and LocationLabel (its 📍 display counterpart)
  Services/SupabaseConfig.swift — project URL + anon key, shared `SupabaseClient` instance
  Services/AppDeepLink.swift    — the `bookmyclass://` URL scheme used by the password-recovery email
  Services/BiometricAuthService.swift — LAContext wrapper (Face ID/Touch ID, passcode fallback)
  Services/PushNotificationManager.swift — APNs permission request + device-token registration
  Services/PayNowQRBuilder.swift — builds a real SGQR/PayNow QR payload string (CRC16 + TLV)
  Services/PayNowConfig.swift    — the coach's PayNow payee mobile number (placeholder, see below)
  Services/SGSportsNewsService.swift — fetches + parses Google News RSS for SG sports headlines
  Services/QuoteOfTheDay.swift   — offline, deterministic daily quote rotation (no network)
```

## How data flows now
- **Auth**: Supabase Auth, email/password, plus password reset (deep-link based) and an optional
  Face ID/Touch ID lock in front of the app (gates access to an already-established session — it
  doesn't replace the password, it's a local re-auth layer; see "Security" below). The sign-up
  screen only creates **student** accounts (see `supabase/README.md` for why, and how to create
  the one coach account).
- **Reads**: `AppStore` fetches courts/slots/bookings/stringing jobs from Postgres via
  PostgREST (`supabase.from(...)`). Row Level Security — not client-side filtering — is what
  actually restricts a student to their own bookings; the coach sees everyone's.
- **Writes**: booking, cancelling, and marking paid all go through Postgres RPC functions
  (`book_slot`, `cancel_booking`, `mark_booking_paid`, `mark_stringing_paid` — see
  `supabase/migrations/…_rpc_functions.sql`) instead of raw table inserts/updates, so slot
  capacity and coach-only actions are enforced *in the database*, not just the UI.
- **Live updates**: `AppStore` subscribes to Supabase Realtime on `bookings`, `slots`,
  `stringing_jobs`, `blocked_hours`, `notifications`, `recurring_rules`, and `waitlist_entries`.
  When a change lands (from either the Student or Coach app, or the SQL editor), the affected list
  refetches automatically. There's also a manual refetch on tab appearance as a fallback in case an
  event is missed.

## Scheduling depth (Phase 5)
- **Reschedule**: a "Reschedule" button next to Cancel on any eligible upcoming lesson booking
  (`Booking.isReschedulable` — lesson-only, same 24h window as cancel) opens
  `RescheduleBookingView`, which reuses the same contiguous-hour-picker as Book. Calls the
  `reschedule_booking` RPC, which cancels the old slot and creates a fresh `pending` booking at the
  new time (the coach re-reviews it, same as any new request).
- **Recurring bookings**: the "Make it weekly" checkbox on Book's lesson confirm card inserts a
  `recurring_rules` row after a successful booking. A daily Supabase cron job turns active rules
  into real bookings ~14 days ahead — see `supabase/README.md`. Manage/cancel active weekly
  bookings from the "Weekly bookings" card on Profile.
- **Waitlists**: a full clinic's "Join" button becomes "Join Waitlist" on Book; if you're already
  waitlisted it shows "Leave Waitlist" and a "You're on the waitlist" tag instead. When a spot frees
  up, the earliest waitlisted student is auto-promoted to a `pending` booking and notified. The
  coach sees a waiting count ("Full · 2 waiting") on Schedule.

## Lesson locations
Booking a private lesson requires a free-form location (`LocationField` on Book's confirm card and
on `RescheduleBookingView`, prefilled from the booking's current location when rescheduling) — a
condo court, a sports-centre court, wherever the student's session actually happens, since (unlike
clinics) that's not a venue the coach manages. Suggestion chips underneath the field
(`AppStore.pastLocationSuggestions`) surface the student's own past entries, most recent first,
derived from already-loaded bookings — no extra query. The submit button stays disabled until a
non-blank location is entered (also enforced server-side — see `supabase/README.md`). Every
slot/booking/schedule row that used to show `CourtLabel(court:)` now shows `LocationLabel` via the
new `Slot.locationDisplay`/`RecurringRule.locationDisplay` (prefers a clinic's real `Court`, falls
back to a lesson's `locationText`) — `CourtLabel` itself was removed as dead code once nothing
called it directly anymore.

## Blocking (and unblocking) days off
Coach → Schedule's "Block Days" button opens a dedicated multi-select calendar (`BlockDaysView`,
`MonthCalendarView`'s new `multiSelectedDates` mode — tapping a day toggles it in/out of a `Set<Date>`
instead of moving a single `selectedDate`; the existing single-select Book/Schedule calendars are
unaffected, since that mode only activates when a binding is supplied), with a Block/Unblock segmented
toggle at the top (switching modes clears the current selection, so you can't block days while
half-thinking you're unblocking them). Days with any existing blocked hours show a dot on the
calendar, mainly useful in Unblock mode to see at a glance what there is to reopen.
- **Block**: `AppStore.blockDays(_:)` upserts every bookable hour (8am–9pm, ~14 rows) for each
  selected date into `blocked_hours` in one batch (`ignoreDuplicates: true`, so re-blocking an
  already-partially-blocked day doesn't error on the hours already blocked).
- **Unblock**: `AppStore.unblockDays(_:)` deletes *all* blocked-hour rows for each selected date in
  one request — fully reopens the day regardless of whether it got blocked in bulk or one hour at a
  time on the main Schedule grid.
- Both verified live against the real project (seeded 28 blocked-hour rows across two days, bulk
  block confirmed idempotent on re-run, bulk unblock confirmed it clears all of them).
- Neither touches existing bookings — blocking only prevents *new* lesson bookings going forward;
  unblocking doesn't restore anything that was already declined/cancelled.
- `BlockDaysView` uses its own local `visibleMonth` (separate from the main Schedule screen's), so
  navigating months inside it refetches `store.blockedHours` for that month — and resyncs back to the
  main screen's month on exit (`finish()`), so the main hour-availability grid doesn't end up showing
  another month's blocked-hours data after you back out.
- **Quick per-day unblock, right where you'd look for it**: selecting a fully-blocked day (every
  bookable hour blocked, however it got that way) on the main Schedule calendar shows a "Day blocked"
  tag and swaps "Add Clinic" for a one-tap "Unblock Day" — no need to open the bulk picker or tap all
  ~14 hours individually just to reopen a single day.
- **Clinic scheduling now actually respects blocked hours** (it didn't before): "Add Clinic" is
  hidden entirely on a fully-blocked day; on a partially-blocked one, the start-hour grid disables
  blocked hours the same way it already disabled past ones, and Save is additionally blocked if the
  chosen start-time-plus-duration would run *into* a later blocked hour even when the start hour
  itself was open (a 90-minute clinic starting right before a blocked hour, for instance) — with an
  inline warning naming the conflicting hour.

## Coach landing page
`CoachOverviewView` had three stat tiles and nothing else — now also shows:
- **Quote of the day** — `QuoteOfTheDay.today`, a small offline/no-network rotation picked
  deterministically by day-of-year (stable all day, no persistence needed).
- **Trending in SG sports** — `SGSportsNewsScroll`, a horizontal scroll of headlines from Google
  News' public RSS search (`SGSportsNewsService`, no API key). This is the app's first network call
  outside Supabase; default App Transport Security already allows it (plain HTTPS, no Info.plist
  changes needed). Same "additive, never a dependency" principle as push notifications elsewhere —
  a failed/offline fetch just renders nothing, never an error state, so a bad network doesn't touch
  the rest of the (fully functional) dashboard. Tapping a headline opens it in the system browser.

## Security features (Phase 1)
- **Password reset**: "Forgot password?" on the sign-in screen sends a Supabase recovery email.
  Requires a redirect URL configured in Supabase Dashboard → Authentication → URL Configuration
  matching `bookmyclass://reset-password` (also registered as a custom URL scheme in
  `project.yml`'s `CFBundleURLTypes`), so the emailed link opens the app directly to
  `SetNewPasswordView` instead of a browser page.
- **Biometric lock**: opt-in (off by default) via the Security card on Profile/Coach Settings.
  When on, `BiometricGateView` blocks RootView on cold launch and on returning to foreground,
  until Face ID/Touch ID succeeds — a failed/cancelled/unavailable prompt falls back to
  re-entering the account password rather than signing out. **Simulator caveat**: biometrics
  aren't enrolled by default — Simulator menu → Features → Face ID/Touch ID → Enrolled, then use
  Features → Face ID → Matching Face / Non-matching Face to test both paths.
- **Push notifications**: opt-in via the system permission prompt (asked once, right after first
  sign-in/unlock — not at cold launch). Requires the Apple Developer/Supabase setup in
  `supabase/README.md`'s "Push notifications" section before anything actually arrives; denying
  the permission is a fully supported no-op (in-app notification badges keep working regardless).
  **Xcode**: this needs the "Push Notifications" capability enabled on the target/provisioning
  profile for a real device build — `project.yml` already wires the entitlements file
  (`BookMyClass.entitlements`, `aps-environment: development`), but a Release/TestFlight/App Store
  build must switch that to `production` (Xcode only does this automatically when it fully manages
  signing — verify explicitly before shipping).

## Testing the full loop (real accounts, real calendar, live sync)
1. **Create the coach account** — see `supabase/README.md` step 3 (Dashboard → Authentication →
   Add user, with `role: coach` in user metadata).
2. **Sign up a student** in the app (the in-app sign-up form).
3. **Sign in as the coach**, go to Coach → Schedule, pick a date on the calendar, tap **Add
   Slot**, fill in court/type/time/capacity/price, save. It appears in that day's list.
4. **Sign in as the student** (or run a second Simulator/device signed in as the student while
   the coach stays signed in on the first — this is the only way to see Realtime actually push
   between two live sessions), go to Book, select the same calendar date, tap Book/Join → Confirm
   & Pay → "I've Paid".
5. Check **Student → Bookings** — the new booking shows up. Check **Coach → Payments** — it's
   listed as Unpaid; tap **Mark Paid**. If both apps are open, the student's booking should flip
   to Paid without any manual refresh (Realtime); otherwise it'll be there next time that screen
   is opened/refetched.
6. Try cancelling a booking outside the 24h window, and one inside it (add a slot dated for
   "now" to see the disabled state).

## Known gaps / things to verify on first real build
- **Realtime API surface**: written against the documented `supabase-swift` 2.x
  `RealtimeChannelV2` / `postgresChange` API. This environment doesn't have a full iOS SDK to
  compile against, so this is unverified until your first real build — if it doesn't compile,
  check the installed `supabase-swift` version's exact Realtime API and adjust
  `AppStore.subscribeRealtime()`; the plain refetch-on-appear fallback still works regardless.
- **Email confirmation**: if Supabase Dashboard → Authentication → Providers → Email has
  "Confirm email" on, a new sign-up won't get a session until the link is clicked — turn it off
  for faster local testing, or check your inbox.
- **Timezone**: `date`/`time` columns are kept as raw strings (see the comment in `Models.swift`)
  and compared/formatted in the device's local calendar throughout, to avoid an off-by-one-day
  bug from decoding date-only columns as UTC. This assumes internal consistency, not full
  timezone-aware scheduling across regions.
- **Fonts/icons**: Archivo isn't bundled (system font fallback), 📍 stands in for a proper icon.
- **PayNow QR is real but unverified against a real banking app**: `PayNowQRBuilder.swift`
  generates a genuine SGQR/PayNow EMV QR payload (not a placeholder image anymore), but
  `PayNowConfig.payeeMobileNumber` is still a placeholder value (`+6500000000`) — **must be
  replaced with the coach's real PayNow-registered mobile number** before this is shown to a real
  student, or payments will be misdirected. Scan-test the generated QR with an actual Singapore
  banking app (any bank's app that supports PayNow) after swapping in the real number — the
  payload was implemented against the publicly documented spec but not verified against a live
  scan in this environment.
- **Auth/push APIs unverified against a real compile**, same caveat as Realtime above: written
  against the documented `supabase-swift` 2.x `AuthClient` (`resetPasswordForEmail`,
  `update(user:)`, `session(from:)`, `AuthChangeEvent.passwordRecovery`) — spot-checked against
  the locally-cached package source at implementation time, but not compiled in this environment.
- **Push notifications need external setup before they do anything**: an APNs Auth Key,
  `supabase functions deploy send-push`, and the secrets/Vault entries in `supabase/README.md` —
  none of that is scriptable from this repo alone.
- **No MFA/passkeys** — Phase 1 deliberately ships biometric-gating-a-password-session, not a
  second server-side auth factor. Treat as a conscious scope cut, not an oversight, if revisited.
- **Phase 5 backend is verified live, Swift UI on top of it is not**: `reschedule_booking`,
  `book_lesson_hours`/`book_slot` (with the new `_create_lesson_booking` helper),
  `join_waitlist`/waitlist auto-promotion, and `materialize_recurring_bookings()` were all exercised
  end-to-end against the actual linked Supabase project (real JWTs, real RLS, real cron invocation)
  — not just eyeballed SQL. The Swift side calling these (`RescheduleBookingView`, the "Make it
  weekly" checkbox, waitlist join/leave in `BookView`/`SlotCard`) still has the same unverified-until-
  first-real-Xcode-build caveat as everything else in this list, since this environment only has
  Command Line Tools, not full Xcode.
- **Lesson-location backend is verified live too**: `book_lesson_hours`/`reschedule_booking` with
  `p_location_text`, the empty-location rejection, and `slots.court_id` being null for lessons were
  all exercised against the real Supabase project the same way as above. The Swift side
  (`LocationField`, `Slot.locationDisplay`) is not — same Xcode-build caveat.
- **SGSportsNewsScroll's RSS *shape* is verified, the Swift *parser* is not**: fetched the actual
  feed URL directly (`curl`) during implementation and confirmed real `<item><title>Headline -
  Source</title><link>…</link></item>` entries matching what `SGSportsNewsService`'s `XMLParser`
  delegate and the "split on ' - '" source-extraction logic both expect — this isn't a guess against
  undocumented behavior. What's *not* verified is the Swift `XMLParser`/`URLSession` code itself
  compiling and running (same Xcode-build caveat as everything else) — but if it does compile, it
  should parse real results correctly. Worst case on any mismatch: zero items, section doesn't
  render (see "additive, not a dependency" above) — it shouldn't be able to crash Overview.
