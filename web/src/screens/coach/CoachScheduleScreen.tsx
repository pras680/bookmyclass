import { dateOnlyFromDate, displayTime } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Coach/CoachScheduleView.swift —
/// read-only for now (blocking/unblocking hours and adding recurring slots
/// aren't ported yet, see AppStore.tsx's header comment).
export function CoachScheduleScreen() {
  const store = useAppStore();
  const selectedDay = dateOnlyFromDate(store.selectedDate);

  function onDateChange(value: string) {
    const [y, m, d] = value.split("-").map(Number);
    store.setSelectedDate(new Date(y, (m ?? 1) - 1, d ?? 1));
  }

  const hourLabel = (hour: number) => displayTime(`${String(hour % 24).padStart(2, "0")}:00:00`);

  return (
    <>
      <div className="card">
        <div className="field">
          <label>Date</label>
          <input type="date" value={selectedDay} onChange={(e) => onDateChange(e.target.value)} />
        </div>
      </div>

      <div className="card">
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
