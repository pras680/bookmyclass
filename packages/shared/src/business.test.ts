import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  canCancelPayment,
  canMarkPaymentAwaiting,
  computeWeekUtilization,
  countCancelledInRange,
  dateOnlyFromDate,
  displayTime,
  hourAvailability,
  hourOccupancy,
  isBookingCancellable,
  isBookingReschedulable,
  isPackageUsable,
  bookingsExcludingReschedule,
  contiguousRuns,
  weekdayName,
  busyHoursAsOccupancy,
  openRescheduleRequest,
  isSessionOver,
  nextStringingStatus,
  normalizePayNowMobileNumber,
  packageCancelNeedsApproval,
  pastBookings,
  remainingPackageHours,
  startOfWeek,
  sumPaidInRange,
  upcomingBookings,
  weekDays,
} from "./business.js";
import type { Booking, BookingStatus, Slot } from "./types.js";

// "Now" for every time-dependent test: Wed 2026-08-19, 12:00 local.
const NOW = new Date(2026, 7, 19, 12, 0, 0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
});

function slot(overrides: Partial<Slot> = {}): Slot {
  return {
    id: "slot",
    coach_id: "coach",
    court_id: null,
    date: "2026-08-20",
    start_time: "10:00:00",
    end_time: "11:00:00",
    type: "lesson",
    capacity: 1,
    booked_count: 1,
    price: 80,
    location_text: "Court",
    ...overrides,
  } as Slot;
}

function booking(status: BookingStatus, slotOverrides: Partial<Slot> = {}, overrides: Partial<Booking> = {}): Booking {
  return {
    id: Math.random().toString(36),
    status,
    payment_status: "unpaid",
    package_id: null,
    cancelled_at: null,
    rescheduled_from: null,
    reschedule_status: null,
    slot: slot(slotOverrides),
    ...overrides,
  } as Booking;
}

describe("date helpers", () => {
  it("dateOnlyFromDate uses the local calendar day", () => {
    expect(dateOnlyFromDate(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });

  it("displayTime formats 12h clock", () => {
    expect(displayTime("00:00:00")).toBe("12:00 AM");
    expect(displayTime("12:30:00")).toBe("12:30 PM");
    expect(displayTime("17:00:00")).toBe("5:00 PM");
  });

  it("startOfWeek is the Sunday on/before the date", () => {
    expect(dateOnlyFromDate(startOfWeek(NOW))).toBe("2026-08-16");
    expect(dateOnlyFromDate(startOfWeek(new Date(2026, 7, 16)))).toBe("2026-08-16");
  });

  it("weekDays spans a month boundary correctly", () => {
    const days = weekDays(new Date(2026, 8, 2)).map(dateOnlyFromDate);
    expect(days).toEqual(["2026-08-30", "2026-08-31", "2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04", "2026-09-05"]);
  });
});

describe("24h cancellation / reschedule rule", () => {
  it("pending can always be withdrawn, even if imminent", () => {
    expect(isBookingCancellable(booking("pending", { date: "2026-08-19", start_time: "13:00:00" }))).toBe(true);
  });

  it("confirmed is cancellable only until 24h before start", () => {
    expect(isBookingCancellable(booking("confirmed", { date: "2026-08-20", start_time: "13:00:00" }))).toBe(true);
    expect(isBookingCancellable(booking("confirmed", { date: "2026-08-20", start_time: "11:00:00" }))).toBe(false);
  });

  it("cancelled/completed are never cancellable", () => {
    expect(isBookingCancellable(booking("cancelled", { date: "2026-09-30" }))).toBe(false);
    expect(isBookingCancellable(booking("completed", { date: "2026-09-30" }))).toBe(false);
  });

  it("a declined reschedule waives the 24h window for cancelling, not for rescheduling again", () => {
    const declined = booking("confirmed", { date: "2026-08-20", start_time: "11:00:00" }, { reschedule_status: "declined" });
    expect(isBookingCancellable(declined)).toBe(true);
    expect(isBookingReschedulable(declined)).toBe(false);
  });

  it("reschedule is lessons-only", () => {
    expect(isBookingReschedulable(booking("pending", { date: "2026-09-30" }))).toBe(true);
    expect(isBookingReschedulable(booking("pending", { date: "2026-09-30", type: "clinic", capacity: 6 }))).toBe(false);
  });
});

describe("booking helpers", () => {
  it("contiguousRuns groups picked hours into one booking per run", () => {
    expect(contiguousRuns([14, 9, 10])).toEqual([{ start: 9, count: 2 }, { start: 14, count: 1 }]);
    expect(contiguousRuns([8, 9, 10, 10])).toEqual([{ start: 8, count: 3 }]);
    expect(contiguousRuns([])).toEqual([]);
  });

  it("weekdayName follows Postgres dow (0 = Sunday)", () => {
    expect(weekdayName(0)).toBe("Sun");
    expect(weekdayName(6)).toBe("Sat");
  });
});

describe("reschedule request helpers", () => {
  it("finds the open request and frees both its and the original's hours", () => {
    const original = booking("confirmed", { date: "2026-08-25", start_time: "10:00:00", end_time: "11:00:00" }, { id: "orig" });
    const request = booking("pending", { date: "2026-08-25", start_time: "10:00:00", end_time: "12:00:00" }, { id: "req", rescheduled_from: "orig" });
    const withdrawn = booking("cancelled", { date: "2026-08-26" }, { id: "old-req", rescheduled_from: "orig" });
    const other = booking("confirmed", { date: "2026-08-25", start_time: "14:00:00", end_time: "15:00:00" }, { id: "other" });
    const all = [original, request, withdrawn, other];
    expect(openRescheduleRequest(all, original)?.id).toBe("req");
    expect(bookingsExcludingReschedule(all, original).map((b) => b.id)).toEqual(["other"]);
  });
});

describe("payment state helpers", () => {
  it("isSessionOver requires confirmed/completed and an elapsed end time", () => {
    expect(isSessionOver(booking("confirmed", { date: "2026-08-19", start_time: "10:00:00", end_time: "11:00:00" }))).toBe(true);
    expect(isSessionOver(booking("confirmed", { date: "2026-08-19", start_time: "11:00:00", end_time: "13:00:00" }))).toBe(false);
    expect(isSessionOver(booking("pending", { date: "2026-08-01" }))).toBe(false);
  });

  it("mark-awaiting only from unpaid on a confirmed booking", () => {
    expect(canMarkPaymentAwaiting(booking("confirmed"))).toBe(true);
    expect(canMarkPaymentAwaiting(booking("pending"))).toBe(false);
    expect(canMarkPaymentAwaiting(booking("confirmed", {}, { payment_status: "awaiting_confirmation" }))).toBe(false);
  });

  it("cancel-payment allowed from unpaid or awaiting, not paid/cancelled", () => {
    expect(canCancelPayment(booking("confirmed", {}, { payment_status: "awaiting_confirmation" }))).toBe(true);
    expect(canCancelPayment(booking("confirmed", {}, { payment_status: "paid" }))).toBe(false);
    expect(canCancelPayment(booking("confirmed", {}, { payment_status: "cancelled" }))).toBe(false);
  });
});

describe("hour availability", () => {
  const multiHour = booking("pending", { date: "2026-08-20", start_time: "14:00:00", end_time: "16:00:00" });

  it("a multi-hour pending lesson occupies each covered hour", () => {
    expect(hourOccupancy("2026-08-20", 14, [multiHour], [])).toBe("booked");
    expect(hourOccupancy("2026-08-20", 15, [multiHour], [])).toBe("booked");
    expect(hourOccupancy("2026-08-20", 16, [multiHour], [])).toBe("open");
  });

  it("cancelled bookings free the hour", () => {
    const cancelled = booking("cancelled", { date: "2026-08-20", start_time: "14:00:00", end_time: "15:00:00" });
    expect(hourOccupancy("2026-08-20", 14, [cancelled], [])).toBe("open");
  });

  it("clinics only count when explicitly passed as clinicSlots", () => {
    const clinic = booking("confirmed", { type: "clinic", capacity: 6, date: "2026-08-20", start_time: "18:00:00", end_time: "19:30:00" });
    expect(hourOccupancy("2026-08-20", 18, [clinic], [])).toBe("open");
    expect(hourOccupancy("2026-08-20", 18, [], [], { clinicSlots: [clinic.slot!] })).toBe("booked");
  });

  it("a half-hour clinic overrun occupies the next hour (matches the server)", () => {
    const clinic = slot({ type: "clinic", capacity: 6, date: "2026-08-20", start_time: "18:00:00", end_time: "19:30:00" });
    expect(hourOccupancy("2026-08-20", 19, [], [], { clinicSlots: [clinic] })).toBe("booked");
    expect(hourOccupancy("2026-08-20", 17, [], [], { clinicSlots: [clinic] })).toBe("open");
    expect(hourOccupancy("2026-08-20", 20, [], [], { clinicSlots: [clinic] })).toBe("open");
  });

  it("a cancelled clinic occupies nothing", () => {
    const clinic = slot({ type: "clinic", capacity: 6, date: "2026-08-20", start_time: "18:00:00", end_time: "19:00:00", cancelled_at: "2026-08-19T01:00:00Z" });
    expect(hourOccupancy("2026-08-20", 18, [], [], { clinicSlots: [clinic] })).toBe("open");
  });

  it("completed sessions still count as occupied", () => {
    const done = booking("completed", { date: "2026-08-17", start_time: "10:00:00", end_time: "11:00:00" });
    expect(hourOccupancy("2026-08-17", 10, [done], [])).toBe("booked");
  });

  it("classmates' busy hours block the grid; a reschedule's own hours don't", () => {
    const busy = [
      { date: "2026-08-20", start_time: "09:00:00", end_time: "10:00:00", booking_id: null },
      { date: "2026-08-20", start_time: "14:00:00", end_time: "16:00:00", booking_id: "mine" },
    ];
    expect(hourOccupancy("2026-08-20", 9, busyHoursAsOccupancy(busy), [])).toBe("booked");
    expect(hourOccupancy("2026-08-20", 15, busyHoursAsOccupancy(busy), [])).toBe("booked");
    expect(hourOccupancy("2026-08-20", 15, busyHoursAsOccupancy(busy, ["mine"]), [])).toBe("open");
  });

  it("blocked hours report blocked", () => {
    expect(hourOccupancy("2026-08-20", 9, [], [{ date: "2026-08-20", start_hour: 9 }])).toBe("blocked");
  });

  it("hourAvailability adds the past check on top", () => {
    expect(hourAvailability("2026-08-19", 9, [], [])).toBe("past");
    expect(hourAvailability("2026-08-19", 13, [], [])).toBe("open");
  });
});

describe("computeWeekUtilization", () => {
  it("booked / (bookable - blocked), counting elapsed hours too", () => {
    const result = computeWeekUtilization({
      weekStart: NOW,
      bookings: [booking("confirmed", { date: "2026-08-17", start_time: "10:00:00", end_time: "12:00:00" })],
      clinicSlots: [slot({ type: "clinic", capacity: 6, date: "2026-08-21", start_time: "18:00:00", end_time: "19:00:00" })],
      blockedHours: [{ date: "2026-08-18", start_hour: 8 }],
    });
    expect(result.totalBookableHours).toBe(7 * 14);
    expect(result.bookedHours).toBe(3);
    expect(result.blockedHours).toBe(1);
    expect(result.openHours).toBe(98 - 3 - 1);
    expect(result.utilizationPercent).toBe(Math.round((3 / 97) * 100));
  });

  it("returns null, not NaN, when the whole week is blocked", () => {
    const blocked = weekDays(NOW).flatMap((d) =>
      Array.from({ length: 14 }, (_, i) => ({ date: dateOnlyFromDate(d), start_hour: 8 + i }))
    );
    const result = computeWeekUtilization({ weekStart: NOW, bookings: [], clinicSlots: [], blockedHours: blocked });
    expect(result.utilizationPercent).toBeNull();
  });
});

describe("dashboard aggregations", () => {
  const start = new Date(2026, 7, 16);
  const end = new Date(2026, 7, 23);

  it("sumPaidInRange counts only paid rows with paid_at in range", () => {
    const rows = [
      { price: 80, payment_status: "paid" as const, paid_at: new Date(2026, 7, 17).toISOString() },
      { price: 50, payment_status: "paid" as const, paid_at: new Date(2026, 7, 10).toISOString() },
      { price: 0, payment_status: "paid" as const, paid_at: null },
      { price: 99, payment_status: "awaiting_confirmation" as const, paid_at: new Date(2026, 7, 17).toISOString() },
    ];
    expect(sumPaidInRange(rows, start, end)).toBe(80);
  });

  it("countCancelledInRange uses cancelled_at, end-exclusive", () => {
    const rows = [
      { cancelled_at: new Date(2026, 7, 18).toISOString() },
      { cancelled_at: end.toISOString() },
      { cancelled_at: null },
    ];
    expect(countCancelledInRange(rows, start, end)).toBe(1);
  });

  it("past/upcoming bookings are ordered and filtered correctly", () => {
    const list = [
      booking("confirmed", { date: "2026-08-10" }),
      booking("confirmed", { date: "2026-08-15" }),
      booking("cancelled", { date: "2026-08-16" }),
      booking("confirmed", { date: "2026-08-25" }),
      booking("pending", { date: "2026-08-21" }),
    ];
    expect(pastBookings(list, 3).map((b) => b.slot!.date)).toEqual(["2026-08-15", "2026-08-10"]);
    expect(upcomingBookings(list).map((b) => b.slot!.date)).toEqual(["2026-08-21", "2026-08-25"]);
    expect(upcomingBookings(list, 1)).toHaveLength(1);
  });
});

describe("packages and stringing", () => {
  it("isPackageUsable requires paid and enough hours", () => {
    expect(isPackageUsable({ payment_status: "paid", remaining_hours: 2 }, 2)).toBe(true);
    expect(isPackageUsable({ payment_status: "paid", remaining_hours: 1 }, 2)).toBe(false);
    expect(isPackageUsable({ payment_status: "awaiting_confirmation", remaining_hours: 8 }, 1)).toBe(false);
  });

  it("remainingPackageHours ignores unpaid packages", () => {
    expect(
      remainingPackageHours([
        { payment_status: "paid", remaining_hours: 7 },
        { payment_status: "unpaid", remaining_hours: 8 },
        { payment_status: "paid", remaining_hours: 2 },
      ])
    ).toBe(9);
  });

  it("package cancel needs approval only once confirmed", () => {
    expect(packageCancelNeedsApproval({ status: "confirmed", package_id: "p" })).toBe(true);
    expect(packageCancelNeedsApproval({ status: "pending", package_id: "p" })).toBe(false);
    expect(packageCancelNeedsApproval({ status: "confirmed", package_id: null })).toBe(false);
  });

  it("stringing status advances through the 4-step workflow", () => {
    expect(nextStringingStatus("queued")).toBe("in_progress");
    expect(nextStringingStatus("in_progress")).toBe("ready");
    expect(nextStringingStatus("ready")).toBe("picked_up");
    expect(nextStringingStatus("picked_up")).toBeNull();
  });
});

describe("normalizePayNowMobileNumber", () => {
  it("accepts SG mobile numbers in common formats", () => {
    expect(normalizePayNowMobileNumber("9123 4567")).toBe("+6591234567");
    expect(normalizePayNowMobileNumber("+65 8123-4567")).toBe("+6581234567");
  });

  it("rejects anything else rather than guessing", () => {
    expect(normalizePayNowMobileNumber("61234567x")).toBeNull();
    expect(normalizePayNowMobileNumber("51234567")).toBeNull();
    expect(normalizePayNowMobileNumber("+6091234567")).toBeNull();
  });
});
