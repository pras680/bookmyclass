// Pure business rules shared by every client that talks to the BookMyClass
// Supabase project. Ported 1:1 from the iOS app's
// ios/BookMyClass/Sources/BookMyClass/Models/Models.swift and
// State/AppStore.swift — keep the two in sync when either changes; these
// mirror (not replace) the server-side checks in supabase/migrations,
// which remain the actual source of truth/enforcement.
import type {
  Booking,
  BlockedHour,
  BusyHour,
  DateOnly,
  HourAvailability,
  PaymentStatus,
  Slot,
  StringingJob,
  StringingStatus,
  StudentPackage,
  TimeString,
  WeekUtilization,
} from "./types.js";

/// Bookable window for private lessons; matches book_lesson_hours' own check.
export const BOOKABLE_HOUR_RANGE = { start: 8, end: 22 } as const;
export const LESSON_HOURLY_RATE = 80;

/// Postgres `date`/`time` columns are kept as plain strings instead of a
/// JS `Date` — parsing a date-only string straight into `Date` attaches
/// UTC midnight, which can shift the calendar day depending on the
/// viewer's timezone. These helpers stay in the device-local calendar,
/// same rationale as `DateOnly`/`TimeString` in Models.swift.

export function dateOnlyFromDate(date: Date): DateOnly {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/// Midnight, local timezone, of this calendar day.
export function asLocalDate(date: DateOnly): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

export function secondsSinceMidnight(time: TimeString): number {
  const parts = time.split(":").map(Number);
  return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
}

/// "17:00:00" -> "5:00 PM"
export function displayTime(time: TimeString): string {
  const totalSeconds = secondsSinceMidnight(time);
  const hour24 = Math.floor(totalSeconds / 3600);
  const minute = Math.floor((totalSeconds % 3600) / 60);
  const period = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${String(minute).padStart(2, "0")} ${period}`;
}

/// "2026-08-18" -> "Tue, Aug 18"
export function displayDate(date: DateOnly): string {
  return asLocalDate(date).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

export function slotStartDateTime(slot: Pick<Slot, "date" | "start_time">): Date {
  return new Date(asLocalDate(slot.date).getTime() + secondsSinceMidnight(slot.start_time) * 1000);
}

/// Already started (or the whole day already passed) — shouldn't be offered for booking.
export function isSlotPast(slot: Pick<Slot, "date" | "start_time">): boolean {
  return slotStartDateTime(slot) < new Date();
}

export function isSlotGroup(slot: Pick<Slot, "capacity">): boolean {
  return slot.capacity > 1;
}

export function isSlotFull(slot: Pick<Slot, "booked_count" | "capacity">): boolean {
  return slot.booked_count >= slot.capacity;
}

export function slotSpotsLabel(slot: Pick<Slot, "booked_count" | "capacity">): string {
  return `${slot.booked_count}/${slot.capacity} spots`;
}

/// What to show on any screen displaying this slot — the coach-managed
/// court for a clinic, or the student's free-form location for a lesson.
export function slotLocationDisplay(slot: Pick<Slot, "court" | "location_text">): string | null {
  if (slot.court) return `${slot.court.name} · ${slot.court.address}`;
  return slot.location_text;
}

/// A still-pending request can always be withdrawn. A confirmed one
/// follows the README's 24-hour free-cancellation rule.
export function isBookingCancellable(booking: Pick<Booking, "status" | "slot"> & Partial<Pick<Booking, "reschedule_status">>): boolean {
  const slot = booking.slot;
  if (!slot) return false;
  switch (booking.status) {
    case "pending":
      return true;
    case "confirmed": {
      // Waived once the coach has declined a (necessarily on-time)
      // request to move it — mirrors cancel_booking.
      if (booking.reschedule_status === "declined") return true;
      const start = slotStartDateTime(slot);
      return new Date() < new Date(start.getTime() - 24 * 3600 * 1000);
    }
    case "cancelled":
    case "completed":
      return false;
  }
}

/// Reschedule follows the same 24h window as cancel — see
/// reschedule_booking's server-side check, which this mirrors for the UI.
/// Lesson-only: clinics have a fixed roster/capacity that doesn't map onto
/// "move to a different open hour" (see the RPC's comment).
export function isBookingReschedulable(booking: Pick<Booking, "status" | "slot">): boolean {
  if (booking.slot?.type !== "lesson") return false;
  // Plain 24h window — a declined reschedule waives the window for
  // cancelling only, not for proposing yet another time.
  return isBookingCancellable({ status: booking.status, slot: booking.slot });
}

/// Hours a student may pick when rescheduling `booking`: its own hours
/// (and those of any open request for it) count as free, because the
/// server ignores the booking being moved when checking conflicts.
export function bookingsExcludingReschedule(bookings: Booking[], booking: Pick<Booking, "id">): Booking[] {
  return bookings.filter((b) => b.id !== booking.id && b.rescheduled_from !== booking.id);
}

/// Groups picked hours into contiguous runs — each run is one booking
/// (book_lesson_hours takes a start + count), e.g. [9,10,14] -> 9×2, 14×1.
export function contiguousRuns(hours: number[]): { start: number; count: number }[] {
  const sorted = [...new Set(hours)].sort((a, b) => a - b);
  const runs: { start: number; count: number }[] = [];
  for (const h of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.start + last.count === h) last.count++;
    else runs.push({ start: h, count: 1 });
  }
  return runs;
}

/// "Every Tue" label for a recurring rule's day_of_week (0 = Sunday).
export function weekdayName(dayOfWeek: number): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][dayOfWeek] ?? "";
}

/// coach_busy_hours rows as booking-shaped occupancy, so hourOccupancy can
/// count other students' lessons the caller can't read directly. Rows for
/// `excludeBookingIds` (a reschedule's own original/request) are dropped.
export function busyHoursAsOccupancy(
  busyHours: BusyHour[],
  excludeBookingIds: string[] = []
): Pick<Booking, "status" | "slot">[] {
  return busyHours
    .filter((h) => !(h.booking_id && excludeBookingIds.includes(h.booking_id)))
    .map((h) => ({
      status: "confirmed" as const,
      slot: { date: h.date, start_time: h.start_time, end_time: h.end_time, type: "lesson" } as Slot,
    }));
}

/// The open reschedule request for an original booking, if any.
export function openRescheduleRequest(bookings: Booking[], original: Pick<Booking, "id">): Booking | null {
  return bookings.find((b) => b.rescheduled_from === original.id && b.status === "pending") ?? null;
}

/// Whether the session this booking is for has already happened — the
/// student's "mark paid" / "cancel payment" actions and the coach's
/// "pending payment" label are both gated on this, not just on
/// `status === 'confirmed'`, per mark_payment_awaiting/cancel_payment's
/// server-side checks in supabase/migrations/20260821133957_payment_status_workflow.sql.
export function isSessionOver(booking: Pick<Booking, "status" | "slot">): boolean {
  if (booking.status !== "confirmed" && booking.status !== "completed") return false;
  const slot = booking.slot;
  if (!slot) return false;
  const end = new Date(asLocalDate(slot.date).getTime() + secondsSinceMidnight(slot.end_time) * 1000);
  return end < new Date();
}

/// A student can self-report a PayNow payment (mark_payment_awaiting) once
/// the booking is confirmed and no payment action has been taken yet.
export function canMarkPaymentAwaiting(booking: Pick<Booking, "status" | "payment_status">): boolean {
  return (booking.status === "confirmed" || booking.status === "completed") && booking.payment_status === "unpaid";
}

/// A student can flag "this class didn't happen" from unpaid or
/// already-self-reported state — see cancel_payment.
export function canCancelPayment(booking: Pick<Booking, "status" | "payment_status">): boolean {
  return (
    (booking.status === "confirmed" || booking.status === "completed") &&
    (booking.payment_status === "unpaid" || booking.payment_status === "awaiting_confirmation")
  );
}

/// Booked/blocked/open for one hour on one day — no "past" check (see
/// hourAvailability, which adds that on top). Split out so the coach
/// dashboard's weekly utilization can tally already-elapsed hours in the
/// current week as booked/blocked/open instead of every one of them
/// reporting "past" and never getting counted.
export function hourOccupancy(
  date: DateOnly,
  hour: number,
  bookings: Pick<Booking, "status" | "slot">[],
  blockedHours: Pick<BlockedHour, "date" | "start_hour">[],
  options?: { clinicSlots?: (Pick<Slot, "date" | "start_time" | "end_time" | "type"> & Partial<Pick<Slot, "cancelled_at">>)[] }
): "booked" | "blocked" | "open" {
  // A pending request already reserved this hour server-side
  // (book_lesson_hours increments booked_count immediately), so it must
  // show as unavailable here too.
  const bookedHere = bookings.some((booking) => {
    const slot = booking.slot;
    // completed still occupied that hour (week utilization counts it).
    if (
      !(booking.status === "pending" || booking.status === "confirmed" || booking.status === "completed") ||
      !slot ||
      slot.type !== "lesson" ||
      slot.date !== date
    ) {
      return false;
    }
    const slotStartHour = Math.floor(secondsSinceMidnight(slot.start_time) / 3600);
    const slotEndHour = Math.floor(secondsSinceMidnight(slot.end_time) / 3600);
    return hour >= slotStartHour && hour < slotEndHour;
  });
  if (bookedHere) return "booked";

  // A scheduled clinic occupies the coach's hours too, whether or not
  // anyone booked it — the server refuses a lesson overlapping one
  // (_create_lesson_booking), so the Schedule grids pass clinicSlots as
  // well as computeWeekUtilization. Any overlap counts, including a
  // half-hour (an 18:00–19:30 clinic occupies the 7 PM hour).
  const clinicHere = options?.clinicSlots?.some((slot) => {
    if (slot.type !== "clinic" || slot.date !== date || slot.cancelled_at) return false;
    return secondsSinceMidnight(slot.start_time) < (hour + 1) * 3600 && secondsSinceMidnight(slot.end_time) > hour * 3600;
  });
  if (clinicHere) return "booked";

  if (blockedHours.some((b) => b.date === date && b.start_hour === hour)) return "blocked";
  return "open";
}

/// Open/booked/blocked/past for one hour on one day — the single source
/// of truth both Book (student) and Schedule (coach) render from. Mirrors
/// AppStore.hourAvailability(date:hour:) in the iOS app.
export function hourAvailability(
  date: DateOnly,
  hour: number,
  bookings: Pick<Booking, "status" | "slot">[],
  blockedHours: Pick<BlockedHour, "date" | "start_hour">[],
  options?: { clinicSlots?: (Pick<Slot, "date" | "start_time" | "end_time" | "type"> & Partial<Pick<Slot, "cancelled_at">>)[] }
): HourAvailability {
  const candidateStart = new Date(asLocalDate(date).getTime() + hour * 3600 * 1000);
  if (candidateStart < new Date()) return "past";
  return hourOccupancy(date, hour, bookings, blockedHours, options);
}

// ── Stringing payments (mirrors the booking payment helpers above — same
// state machine, see supabase/migrations/20260821155720_stringing_payment_status.sql) ──

export function canMarkStringingPaymentAwaiting(job: Pick<StringingJob, "payment_status">): boolean {
  return job.payment_status === "unpaid";
}

export function canCancelStringingPayment(job: Pick<StringingJob, "payment_status">): boolean {
  return job.payment_status === "unpaid" || job.payment_status === "awaiting_confirmation";
}

/// Queued -> in progress -> ready -> picked up. Used by the coach's
/// "Advance status" action on the Stringing tab; `null` once picked up
/// (terminal state, nothing further to advance to).
const STRINGING_STATUS_SEQUENCE: StringingStatus[] = ["queued", "in_progress", "ready", "picked_up"];

export function nextStringingStatus(status: StringingStatus): StringingStatus | null {
  const index = STRINGING_STATUS_SEQUENCE.indexOf(status);
  return index >= 0 && index < STRINGING_STATUS_SEQUENCE.length - 1 ? STRINGING_STATUS_SEQUENCE[index + 1] : null;
}

// ── Package hours (see supabase/migrations/20260821161138_package_hours.sql) ──

export function isPackageUsable(pkg: Pick<StudentPackage, "payment_status" | "remaining_hours">, hoursNeeded: number): boolean {
  return pkg.payment_status === "paid" && pkg.remaining_hours >= hoursNeeded;
}

export function canMarkPackagePaymentAwaiting(pkg: Pick<StudentPackage, "payment_status">): boolean {
  return pkg.payment_status === "unpaid";
}

export function canCancelPackagePurchase(pkg: Pick<StudentPackage, "payment_status">): boolean {
  return pkg.payment_status === "unpaid" || pkg.payment_status === "awaiting_confirmation";
}

/// A student can only withdraw/cancel a package-funded booking through the
/// normal cancel flow the same as any other — this just tells the UI
/// whether that cancellation is the "instant" kind or will require the
/// coach's approval (see cancel_booking's server-side branch), so it can
/// show the right confirmation copy before the student commits to it.
export function packageCancelNeedsApproval(booking: Pick<Booking, "status" | "package_id">): boolean {
  return booking.package_id != null && booking.status === "confirmed";
}

// ── Week utilities (Home dashboard) — Sunday-start, local-calendar, same
// convention as dateOnlyFromDate/asLocalDate elsewhere in this file. No
// week-range utility existed anywhere in the codebase before this. ──────────

/// Local midnight of the Sunday on/before `date`.
export function startOfWeek(date: Date): Date {
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  start.setDate(start.getDate() - start.getDay());
  return start;
}

/// Local midnight of the following Sunday — an exclusive upper bound, so a
/// week is `[start, endExclusive)`.
export function endOfWeekExclusive(date: Date): Date {
  const end = startOfWeek(date);
  end.setDate(end.getDate() + 7);
  return end;
}

export function weekRange(date: Date): { start: Date; endExclusive: Date } {
  return { start: startOfWeek(date), endExclusive: endOfWeekExclusive(date) };
}

/// The 7 local-midnight Dates of the week containing `date`, Sunday first.
/// Correct by construction across a month boundary (e.g. Aug 30 – Sep 5) —
/// each is a real `Date`, not string/month arithmetic.
export function weekDays(date: Date): Date[] {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    return d;
  });
}

export function isWithinRange(timestamp: string | null, start: Date, endExclusive: Date): boolean {
  if (!timestamp) return false;
  const t = new Date(timestamp).getTime();
  return t >= start.getTime() && t < endExclusive.getTime();
}

// ── Home dashboard aggregations ─────────────────────────────────────────

/// Sunday–Saturday utilization: bookedHours / (totalBookableHours -
/// blockedHours). `utilizationPercent` is `null` (not `NaN`) when the
/// whole week's bookable time was blocked out. Lessons *and* clinics both
/// count as occupied (pass `clinicSlots` — hourAvailability/hourOccupancy's
/// normal lesson-only semantics stay untouched for the Schedule screens).
export function computeWeekUtilization(args: {
  weekStart: Date;
  bookings: Pick<Booking, "status" | "slot">[];
  clinicSlots: Pick<Slot, "date" | "start_time" | "end_time" | "type">[];
  blockedHours: Pick<BlockedHour, "date" | "start_hour">[];
  hourRange?: { start: number; end: number };
}): WeekUtilization {
  const { start, end } = args.hourRange ?? BOOKABLE_HOUR_RANGE;
  const days = weekDays(args.weekStart).map(dateOnlyFromDate);

  let bookedHours = 0;
  let blockedHours = 0;
  let openHours = 0;

  for (const day of days) {
    for (let hour = start; hour < end; hour++) {
      const occupancy = hourOccupancy(day, hour, args.bookings, args.blockedHours, { clinicSlots: args.clinicSlots });
      if (occupancy === "booked") bookedHours++;
      else if (occupancy === "blocked") blockedHours++;
      else openHours++;
    }
  }

  const totalBookableHours = days.length * (end - start);
  const denominator = totalBookableHours - blockedHours;
  const utilizationPercent = denominator > 0 ? Math.round((bookedHours / denominator) * 100) : null;

  return { totalBookableHours, blockedHours, bookedHours, openHours, utilizationPercent };
}

/// Real cash collected in a date range — one function reused for
/// bookings/stringing jobs/package purchases, all of which share the same
/// price/payment_status/paid_at shape. Package-funded $0 bookings are
/// excluded automatically: _create_lesson_booking never sets paid_at on
/// them, so they never match the range filter regardless of price.
export function sumPaidInRange(
  rows: { price: number; payment_status: PaymentStatus; paid_at: string | null }[],
  start: Date,
  endExclusive: Date
): number {
  return rows
    .filter((r) => r.payment_status === "paid" && isWithinRange(r.paid_at, start, endExclusive))
    .reduce((sum, r) => sum + r.price, 0);
}

/// Count of bookings actually *cancelled* during this range (via
/// cancelled_at, set by cancel_booking/reject_booking) — not bookings
/// whose *session* happened to be scheduled in this range. Pre-migration
/// cancellations have cancelled_at = null and are correctly excluded.
export function countCancelledInRange(bookings: Pick<Booking, "cancelled_at">[], start: Date, endExclusive: Date): number {
  return bookings.filter((b) => isWithinRange(b.cancelled_at, start, endExclusive)).length;
}

/// Sort key shared by pastBookings/upcomingBookings — same
/// "${date}${start_time}" string-concatenation convention used elsewhere
/// in the app, which sorts correctly since both are fixed-width formats.
function bookingSortKey(booking: Pick<Booking, "slot">): string {
  return `${booking.slot?.date ?? ""}${booking.slot?.start_time ?? ""}`;
}

/// The student's most recent sessions that have actually happened (see
/// isSessionOver — status confirmed/completed AND the slot's end time has
/// passed), most recent first. Used by the student Home dashboard's
/// "recent sessions" / "past 3 bookings".
export function pastBookings(bookings: Booking[], limit: number): Booking[] {
  return bookings
    .filter((b) => isSessionOver(b))
    .sort((a, b) => bookingSortKey(b).localeCompare(bookingSortKey(a)))
    .slice(0, limit);
}

/// The student's upcoming (not yet happened) pending/confirmed bookings,
/// soonest first — extracted from StudentScheduleScreen so the dashboard
/// and the Schedule tab share one definition instead of two.
export function upcomingBookings(bookings: Booking[], limit?: number): Booking[] {
  const sorted = bookings
    .filter((b) => (b.status === "pending" || b.status === "confirmed") && !isSlotPast(b.slot ?? { date: "", start_time: "" }))
    .sort((a, b) => bookingSortKey(a).localeCompare(bookingSortKey(b)));
  return limit != null ? sorted.slice(0, limit) : sorted;
}

/// Total usable package hours across every *paid* package a student owns
/// (unpaid/awaiting/cancelled packages shouldn't count toward a balance
/// they haven't actually secured yet).
export function remainingPackageHours(pkgs: Pick<StudentPackage, "payment_status" | "remaining_hours">[]): number {
  return pkgs.filter((p) => p.payment_status === "paid").reduce((sum, p) => sum + p.remaining_hours, 0);
}

/// Normalizes a coach-entered PayNow mobile number to E.164
/// ("+65XXXXXXXX"). Returns null (reject at save time, never silently
/// fall back) if it doesn't look like a valid Singapore mobile number —
/// a wrong number here would silently misroute real money once students
/// start scanning it.
export function normalizePayNowMobileNumber(input: string): string | null {
  const digits = input.replace(/[\s-]/g, "");
  if (/^\+65[689]\d{7}$/.test(digits)) return digits;
  if (/^[689]\d{7}$/.test(digits)) return `+65${digits}`;
  return null;
}
