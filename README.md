# Handoff: BookMyClass —  Coaching Booking App

## Overview
A mobile app for a tennis instructor ("BookMyClass") letting students book lesson/clinic slots, set up recurring weekly sessions, request/track stringing jobs, and pay via Singapore PayNow QR. The coach gets a separate dashboard: today's schedule/availability editor, payments ledger with PayNow QR display, and revenue/utilization reports. Cancellations are blocked (or flagged) inside 24 hours of a session.

## iOS App
A native SwiftUI implementation of this design lives in [`ios/`](ios/README.md) — full app, all
screens below, backed by a real Supabase project ([`supabase/`](supabase/README.md)): email/password
auth, live database reads/writes, and Realtime sync between the Student and Coach views. See
`ios/README.md` for how to generate and open the Xcode project (via XcodeGen), how to test the
full booking loop end to end, and known gaps vs. the HTML prototype (fonts, icons, real PayNow QR
asset).

## Web App
A React + TypeScript implementation lives in [`web/`](web/) — same Supabase project as the iOS
app, so a booking made in one shows up live in the other. It currently covers auth, Book (private
lesson hour-grid + clinic list), Bookings (cancel), Profile, and a coach Overview/Schedule; the
rest of the iOS screens (Stringing, recurring/waitlist, Payments, Reports, Settings, biometric
lock, push) aren't ported yet — see the header comment in `web/src/state/AppStore.tsx` for the
current gap list.

```
npm install                # from repo root — sets up the npm workspace
npm run web:dev             # starts the Vite dev server
npm run web:build           # typecheck + production build
```

`web/.env` (gitignored, copy from `web/.env.example`) holds `VITE_SUPABASE_URL` /
`VITE_SUPABASE_ANON_KEY` — same public anon key as `SupabaseConfig.swift`, safe to expose since
every table it touches is gated by the RLS policies in `supabase/migrations`.

## Monorepo Layout — Sharing Between iOS and Web
Swift and TypeScript can't share code directly, so "one branch, two clients" here means: one
Supabase backend both clients hit, plus a `packages/shared` TypeScript package that is the single
source of truth for anything the *web* stack needs to encode as code (the iOS app encodes the same
rules independently in Swift — keep the two in sync by hand when either changes):

- **`supabase/`** — the actual source of truth: schema, RLS policies, and RPC functions (e.g.
  `book_lesson_hours`, `cancel_booking`) that both clients call. This is the real shared layer;
  everything below just mirrors it in each language.
- **`packages/shared/`** — DB row types (`types.ts`), pure business rules ported from
  `Models.swift`/`AppStore.swift` (24h cancellation window, hour-availability computation, display
  formatting), and typed RPC call signatures (`rpc.ts`). Consumed by `web/` via an npm workspace
  dependency (`@bookmyclass/shared`).
- **`ios/`** and **`web/`** — the two clients. Each has its own screens/state/services layer, but
  both should stay behavioral mirrors of each other and of the Modernist design in the `.dc.html`
  files below — when a booking rule changes, update `Models.swift`/`AppStore.swift` *and*
  `packages/shared`.

## About the Design Files
The files in this bundle are **design references built in HTML** (Claude "Design Component" format — plain HTML/CSS/JS, no build step) — prototypes showing intended look, content, and interaction, not production code to copy directly. The task is to **recreate these designs in your target codebase's actual stack** (React Native, Flutter, SwiftUI, native Android, or web React — whichever this project uses, or the best fit if none exists yet) using that stack's own component/state patterns. Treat the HTML as the source of truth for layout, copy, states, and visual style — not as code to embed.

## Fidelity
**High-fidelity.** Colors, type, spacing, and component styling come directly from an attached design system (tokens below) and should be recreated pixel-for-pixel. Content/copy shown (student names, prices, dates) is placeholder — wire to real data.

## Primary file
`BookMyClass Modernist.dc.html` is the finished, interactive design — a single phone-shell mockup with a Student/Coach role switch at the top and a bottom tab bar per role. Open it directly in a browser (it's self-contained aside from the `_ds/modernist-.../` stylesheet folder and `support.js`, a small template-runtime shim used only for the prototype's live interactivity — do not port `support.js` itself, just its resulting behavior).

`screens-modernist.html` and `screens-industry.html` are earlier static comparison layouts (two alternate visual directions); `BookMyClass App (canvas comparison).dc.html` shows both side by side. The **Modernist** direction (red/white/black, architectural) is the one selected and fully built out in the primary file — use it as the reference, not the Industry (blueprint/steel-blue) one.

## Screens / Views

### Shared shell
- Status bar (time, app name "BookMyClass", a status dot) — 30px tall.
- Top bar: screen title (h4, Archivo 800 weight) + a Student/Coach segmented toggle (top-right), 2px bottom divider.
- Content area: scrollable, 16px padding, 16px gap between sections (`--space-4`).
- Bottom tab bar: 4 tabs per role, 2px top divider, active tab highlighted (tweakable: solid color / pill / underline — pill accent fill is the current default).

### Student — Book (default landing tab)
- Segmented control: Lesson / Stringing / Clinic service type.
- "This week" date-chip row (Mon–Fri), selected day inverted (black fill).
- List of open slot cards: time range, court + session type, trailing "Book"/"Join" button (primary red fill).
- Group clinics show spots filled (e.g. "2/6 spots").
- "Make it weekly" card with a checkbox to convert the selection into a recurring booking.

### Student — Bookings
- Upcoming session cards (private lesson, group clinic) with date/time, **court location**, coach, price.
-past successful and cancelled bookings with date and time
- **24-hour cancellation rule**: a booking within 24h shows a disabled "Cancel" button + an outlined "Within 24h" tag instead. Bookings outside the window show an active "Cancel booking" button that opens a confirm dialog.
- Past sessions list, dimmed, marked completed/paid.

### Student — Stringing
List view:
- One card per racket job: racket model, string + tension, status tag (Queued / In progress / Ready), drop-off/ready-by dates, price, paid/unpaid tag.
- "New Stringing Request" button (secondary/outline) opens the form view.

New-request view:
- Back link, then fields: Racket, String type, Tension (lbs), Notes (textarea), Submit button.

### Student — Profile
- Avatar initials + name + member-since.
- Contact card, payment-history summary card, Sign Out button.

### Confirm & Pay (booking checkout — see earlier comparison screens for full layout)
- Order summary card (session, date/time, **court location**, coach, total due).
- 24-hour free-cancellation notice banner.
- **PayNow QR block**: "Pay with PayNow" heading, QR code image (square, hairline border — replace the placeholder checkerboard with the coach's real PayNow QR export), UEN/coach name caption below it.
- "I've Paid" primary button + a note that the coach confirms payment manually after checking her bank app (no PayNow API — this is a manual reconciliation flow by design).

### Coach — Overview
- 3-up stat row: sessions today, revenue this week, outstanding balance.
- Today's schedule list (student, session type, **court location**, confirmed tag).
- Recent activity feed (plain text log lines).

### Coach — Schedule
- Day header + "Edit availability" action.
- Hourly availability rows: Open / booked-with-student-name-and-**court** tags.
- "Add Recurring Slot" button.

### Coach — Payments
- All/Unpaid filter segmented control.
- Payments table: student, item, paid/unpaid status tag.
- Coach's own PayNow QR card (small), captioned "Shown to students at checkout" — this is the same QR asset shown to students during checkout, displayed here for the coach's reference.

### Coach — Reports
- Weekly revenue bar chart (6-week horizontal bars with value labels).
- 2-up stat row: sessions this month, active students.
- "Top students by spend" ranked list card.

## Court Location
Every screen that shows a booking or open slot must also show which court it's at (name +
venue/address) — this applies to the slot list on Book, the session cards on Bookings, the
order summary on Confirm & Pay, and the schedule views on Coach — Overview and Coach — Schedule.
Keep it as a plain text label (no map embed) consistent with the flat, no-imagery Modernist
system; a `court` field belongs on the `slots[]`/booking data, not hardcoded per screen.

## Interactions & Behavior
- Role toggle (Student/Coach) and all tab switches are simple state swaps — no transition animation in the prototype; add a standard slide/fade per your platform's tab conventions.
- Stringing list ⇄ new-request form is a two-state view swap within the same tab.
- Cancel booking (outside 24h) opens a modal dialog with Keep/Confirm actions.
- The 24-hour cancellation cutoff should be computed from real session start time vs. now — the prototype hardcodes this per-card for demo purposes; implement as a real countdown check.
- PayNow "I've Paid" button should notify the coach (push/in-app) that a student claims payment; coach then manually flips the booking/job to Paid in the Payments screen. There is no automatic payment verification — PayNow has no public API for this.

## State Management
Suggested state shape:
- `session` — role: student | coach, current user id
- `slots[]` — availability slots: id, date, start, end, court (id, name, address), type (private/clinic), capacity, bookedCount
- `bookings[]` — id, studentId, slotId, status (confirmed/cancelled/completed), price, paid (bool), createdAt
- `recurringRules[]` — weekly repeat definitions tied to a slot template
- `stringingJobs[]` — id, studentId, racket, string, tension, notes, status (queued/in_progress/ready/picked_up), dropOffDate, readyByDate, price, paid
- `payments[]` or a `paid` flag + `paidAt`/`confirmedBy` fields on bookings/jobs — manual coach confirmation, not a payment gateway webhook
- Derived: `isCancellable(booking) = now < booking.start - 24h`

## Design Tokens (Modernist system)
- Colors: `--color-bg #f3f2f2`, `--color-text #201e1d`, `--color-accent #ec3013` (single red accent, tonal ramp 100–900 via OKLCH), `--color-surface #eae9e9`, `--color-divider` = 40%-opacity text color.
- Type: Archivo for both headings and body (`--font-heading`, `--font-body`); weights 400/600/800.
- Radius: `0px` everywhere (`--radius-md: 0`) — no rounded corners anywhere, by design.
- Spacing scale: `--space-1` … `--space-6` (density 1.00×) — see `_ds/modernist-.../styles.css` for exact px values.
- Shadows: `--shadow-sm/md/lg`, tuned low-contrast (flat aesthetic, shadows used sparingly for the phone shell only).
- Dividers: 2px solid rules between major sections (not 1px hairlines) — a signature of this system.
- Buttons: `.btn-primary` (solid red fill, flush-left label), `.btn-secondary` (outline), `.btn-ghost` (text only) — never centered labels.
- Full token/component reference: `_ds/modernist-ce72a659-18ed-436d-b789-70ed4bae006e/styles.css` and its `readme.md`.

## Assets
- No photography used. The iOS app generates a real, scannable PayNow QR code on-device (SGQR/EMV
  QR Code spec, CoreImage-rendered — see `ios/BookMyClass/Sources/BookMyClass/Services/PayNowQRBuilder.swift`)
  rather than using a static image export; the HTML prototype's `.qr` class is still just a
  checkerboard placeholder, since it predates that.
- Icons: plain Unicode glyphs stand in for icons in this prototype (a dot, ×, +, gear). Recreate with Lucide icons (the design system's specified icon set) in the real build.
- Fonts: Archivo, loaded via Google Fonts `@import` in `styles.css`.

## Files
- `ios/` — native SwiftUI app implementing this spec (see `ios/README.md`)
- `supabase/` — backend schema, RLS policies, and seed data for the Supabase project (see `supabase/README.md`)
- `BookMyClass Modernist.dc.html` — the built, interactive design (primary reference)
- `screens-modernist.html`, `screens-industry.html` — earlier static per-direction comparison screens
- `BookMyClass App (canvas comparison).dc.html` — side-by-side canvas of both directions
- `_ds/modernist-ce72a659-18ed-436d-b789-70ed4bae006e/` — the full Modernist design-system source (styles.css, readme.md, component examples)
- `_ds/industry-8e8ed98e-d4fa-4caa-b857-0a4013b2da85/` — the alternate (unused) Industry design-system source, kept for reference
- `support.js` — prototype-only template runtime; not for porting
