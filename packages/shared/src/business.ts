// Pure business rules shared by every client that talks to the BookMyClass
// Supabase project. Ported 1:1 from the iOS app's
// ios/BookMyClass/Sources/BookMyClass/Models/Models.swift and
// State/AppStore.swift — keep the two in sync when either changes; these
// mirror (not replace) the server-side checks in supabase/migrations,
// which remain the actual source of truth/enforcement.
import type { Booking, BlockedHour, DateOnly, HourAvailability, Slot, TimeString } from "./types.js";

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
export function isBookingCancellable(booking: Pick<Booking, "status" | "slot">): boolean {
  const slot = booking.slot;
  if (!slot) return false;
  switch (booking.status) {
    case "pending":
      return true;
    case "confirmed": {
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
  return isBookingCancellable(booking);
}

/// Open/booked/blocked/past for one hour on one day — the single source
/// of truth both Book (student) and Schedule (coach) render from. Mirrors
/// AppStore.hourAvailability(date:hour:) in the iOS app.
export function hourAvailability(
  date: DateOnly,
  hour: number,
  bookings: Pick<Booking, "status" | "slot">[],
  blockedHours: Pick<BlockedHour, "date" | "start_hour">[]
): HourAvailability {
  const candidateStart = new Date(asLocalDate(date).getTime() + hour * 3600 * 1000);
  if (candidateStart < new Date()) return "past";

  // A pending request already reserved this hour server-side
  // (book_lesson_hours increments booked_count immediately), so it must
  // show as unavailable here too.
  const bookedHere = bookings.some((booking) => {
    const slot = booking.slot;
    if (
      !(booking.status === "pending" || booking.status === "confirmed") ||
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

  if (blockedHours.some((b) => b.date === date && b.start_hour === hour)) return "blocked";
  return "open";
}
