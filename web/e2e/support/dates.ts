/// Singapore calendar date `offsetDays` from today, as "YYYY-MM-DD" — slot
/// dates are Singapore wall-clock dates, whatever timezone the test host is in.
export function sgDate(offsetDays = 0): string {
  const now = new Date(Date.now() + 8 * 3600 * 1000); // shift to SGT, read as UTC
  now.setUTCDate(now.getUTCDate() + offsetDays);
  return now.toISOString().slice(0, 10);
}

/// "Wed, Nov 25"-style label the app shows for a date (displayDate).
export function dateLabel(offsetDays = 0): string {
  const [y, m, d] = sgDate(offsetDays).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/// "10:00 AM"-style label the slot grid shows for an hour.
export function hourLabel(hour: number): string {
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return `${h12}:00 ${hour >= 12 ? "PM" : "AM"}`;
}
