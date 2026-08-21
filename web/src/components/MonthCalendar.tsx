import { dateOnlyFromDate } from "@bookmyclass/shared";

const WEEKDAY_SYMBOLS = ["S", "M", "T", "W", "T", "F", "S"];

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/DesignSystem/CalendarView.swift's
/// MonthCalendarView — a flat, 0-radius month grid instead of a native
/// `<input type="date">`, so Book/Coach Schedule visually match iOS
/// (month nav, marked-date dots for days with open slots, selected/today
/// highlighting). Single-select only — iOS's multi-select "Block Days"
/// mode isn't ported (blocking hours isn't wired up on web yet).
export function MonthCalendar({
  visibleMonth,
  selectedDate,
  onVisibleMonthChange,
  onSelectedDateChange,
  markedDates,
}: {
  visibleMonth: Date;
  selectedDate: Date;
  onVisibleMonthChange: (date: Date) => void;
  onSelectedDateChange: (date: Date) => void;
  markedDates: Set<string>;
}) {
  const monthLabel = visibleMonth.toLocaleDateString("en-US", { month: "long", year: "numeric" });

  function shiftMonth(delta: number) {
    onVisibleMonthChange(new Date(visibleMonth.getFullYear(), visibleMonth.getMonth() + delta, 1));
  }

  const days = daysInGrid(visibleMonth);
  const today = dateOnlyFromDate(new Date());
  const selectedDay = dateOnlyFromDate(selectedDate);

  return (
    <div>
      <div className="calendar-header">
        <button onClick={() => shiftMonth(-1)} aria-label="Previous month">
          ←
        </button>
        <span className="card-title">{monthLabel}</span>
        <button onClick={() => shiftMonth(1)} aria-label="Next month">
          →
        </button>
      </div>
      <div className="calendar-weekday-row">
        {WEEKDAY_SYMBOLS.map((symbol, i) => (
          <span key={i}>{symbol}</span>
        ))}
      </div>
      <div className="calendar-grid">
        {days.map((day, i) => {
          if (!day) return <div key={i} style={{ height: 36 }} />;
          const dayKey = dateOnlyFromDate(day);
          const isSelected = dayKey === selectedDay;
          const isToday = dayKey === today;
          const isMarked = markedDates.has(dayKey);
          return (
            <button
              key={i}
              className={`calendar-day ${isSelected ? "selected" : isToday ? "today" : ""} ${isMarked ? "marked" : ""}`}
              onClick={() => onSelectedDateChange(day)}
            >
              <span style={{ fontWeight: isToday ? 700 : 400 }}>{day.getDate()}</span>
              <span className="dot" />
            </button>
          );
        })}
      </div>
    </div>
  );
}

/// Returns a 7-per-row grid of dates for the visible month, padded with
/// `null` for the leading/trailing blanks so the grid aligns under weekday
/// headers. Weeks start Sunday, matching CalendarView.swift's en_US default.
function daysInGrid(visibleMonth: Date): (Date | null)[] {
  const year = visibleMonth.getFullYear();
  const month = visibleMonth.getMonth();
  const firstOfMonth = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const leadingBlanks = firstOfMonth.getDay(); // 0 = Sunday

  const days: (Date | null)[] = Array(leadingBlanks).fill(null);
  for (let d = 1; d <= daysInMonth; d++) {
    days.push(new Date(year, month, d));
  }
  while (days.length % 7 !== 0) {
    days.push(null);
  }
  return days;
}
