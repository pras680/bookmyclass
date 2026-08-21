import { useMemo } from "react";
import { displayTime, dateOnlyFromDate } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { MonthCalendar } from "../../components/MonthCalendar";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Coach/CoachScheduleView.swift —
/// read-only for now (blocking/unblocking hours and adding recurring slots
/// aren't ported yet, see AppStore.tsx's header comment).
export function CoachScheduleScreen() {
  const store = useAppStore();
  const selectedDay = dateOnlyFromDate(store.selectedDate);
  const markedDates = useMemo(() => new Set(store.slots.map((s) => s.date)), [store.slots]);

  const hourLabel = (hour: number) => displayTime(`${String(hour % 24).padStart(2, "0")}:00:00`);

  return (
    <>
      <div className="card">
        <MonthCalendar
          visibleMonth={store.visibleMonth}
          selectedDate={store.selectedDate}
          onVisibleMonthChange={store.setVisibleMonth}
          onSelectedDateChange={store.setSelectedDate}
          markedDates={markedDates}
        />
      </div>

      <div className="card">
        <p className="card-title">{store.selectedDate.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</p>
        <div className="hour-grid">
          {Array.from({ length: store.bookableHourRange.end - store.bookableHourRange.start }, (_, i) => store.bookableHourRange.start + i).map(
            (hour) => {
              const availability = store.hourAvailability(selectedDay, hour);
              return (
                <div key={hour} className={`hour-btn ${availability}`} style={{ cursor: "default" }}>
                  {hourLabel(hour)}
                </div>
              );
            }
          )}
        </div>
      </div>
    </>
  );
}
