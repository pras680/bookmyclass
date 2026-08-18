import { useMemo, useState } from "react";
import { dateOnlyFromDate, displayTime, isSlotFull, isSlotGroup, slotLocationDisplay, slotSpotsLabel, type Slot } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

type Filter = "Lesson" | "Clinic";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Student/BookView.swift.
/// Simplified: a native date picker stands in for the month calendar grid,
/// and "make it weekly"/waitlist aren't ported yet (see AppStore.tsx's
/// header comment for the fuller list of what's left).
export function BookScreen() {
  const store = useAppStore();
  const [filter, setFilter] = useState<Filter>("Lesson");
  const [selectedHours, setSelectedHours] = useState<number[]>([]);
  const [locationText, setLocationText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  const selectedDay = dateOnlyFromDate(store.selectedDate);

  const clinicSlots = useMemo(
    () => store.slots.filter((s) => s.date === selectedDay && s.type === "clinic"),
    [store.slots, selectedDay]
  );

  function onDateChange(value: string) {
    const [y, m, d] = value.split("-").map(Number);
    store.setSelectedDate(new Date(y, (m ?? 1) - 1, d ?? 1));
    setSelectedHours([]);
  }

  function toggleHour(hour: number) {
    setSelectedHours((prev) => {
      if (prev.includes(hour)) {
        const lo = Math.min(...prev);
        const hi = Math.max(...prev);
        if (hour === lo || hour === hi) return prev.filter((h) => h !== hour);
        return [hour];
      }
      if (prev.length === 0) return [hour];
      const lo = Math.min(...prev);
      const hi = Math.max(...prev);
      return hour === lo - 1 || hour === hi + 1 ? [...prev, hour].sort((a, b) => a - b) : [hour];
    });
  }

  const hourLabel = (hour: number) => displayTime(`${String(hour % 24).padStart(2, "0")}:00:00`);

  async function submitLesson() {
    const trimmed = locationText.trim();
    if (!trimmed || selectedHours.length === 0) return;
    setIsSubmitting(true);
    const start = Math.min(...selectedHours);
    const success = await store.bookLessonHours(selectedDay, start, selectedHours.length, trimmed);
    setIsSubmitting(false);
    if (success) {
      setSelectedHours([]);
      setLocationText("");
    }
  }

  async function bookClinic(slot: Slot) {
    setIsSubmitting(true);
    await store.book(slot);
    setIsSubmitting(false);
  }

  return (
    <>
      <div className="segmented">
        {(["Lesson", "Clinic"] as Filter[]).map((f) => (
          <button key={f} className={f === filter ? "active" : ""} onClick={() => setFilter(f)}>
            {f}
          </button>
        ))}
      </div>

      <div className="card">
        <div className="field">
          <label>Date</label>
          <input type="date" value={selectedDay} onChange={(e) => onDateChange(e.target.value)} />
        </div>
      </div>

      {filter === "Lesson" ? (
        <>
          <div className="card">
            <span className="muted">Tap one or more hours — they must be back-to-back.</span>
            <div className="hour-grid">
              {Array.from({ length: store.bookableHourRange.end - store.bookableHourRange.start }, (_, i) => store.bookableHourRange.start + i).map(
                (hour) => {
                  const availability = store.hourAvailability(selectedDay, hour);
                  const isSelected = selectedHours.includes(hour);
                  return (
                    <button
                      key={hour}
                      className={`hour-btn ${isSelected ? "selected" : ""} ${availability}`}
                      disabled={availability !== "open"}
                      onClick={() => toggleHour(hour)}
                    >
                      {hourLabel(hour)}
                    </button>
                  );
                }
              )}
            </div>
          </div>

          {selectedHours.length > 0 && (
            <div className="card">
              <div className="row-between">
                <div>
                  <p className="heading">
                    {selectedHours.length} hour{selectedHours.length === 1 ? "" : "s"} selected
                  </p>
                  <span className="muted">
                    {hourLabel(Math.min(...selectedHours))} – {hourLabel(Math.max(...selectedHours) + 1)}
                  </span>
                </div>
                <p className="heading">${selectedHours.length * store.lessonHourlyRate}</p>
              </div>
              <div className="field">
                <label>Location</label>
                <input value={locationText} onChange={(e) => setLocationText(e.target.value)} placeholder="e.g. Farrer Park Tennis Centre" />
              </div>
              <button className="btn btn-primary" disabled={isSubmitting || !locationText.trim()} onClick={submitLesson}>
                {isSubmitting ? "Submitting…" : "Confirm Booking"}
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          {clinicSlots.length === 0 && <span className="muted">No open clinics on this day.</span>}
          {clinicSlots.map((slot) => (
            <div className="card" key={slot.id}>
              <div className="row-between">
                <div>
                  <p className="heading">
                    {displayTime(slot.start_time)} – {displayTime(slot.end_time)}
                  </p>
                  <span className="muted">Group clinic</span>
                  {slotLocationDisplay(slot) && <div className="muted">{slotLocationDisplay(slot)}</div>}
                  {isSlotGroup(slot) && <span className="tag tag-accent">{slotSpotsLabel(slot)}</span>}
                </div>
                <div className="stack-end">
                  <p className="heading">${slot.price}</p>
                  <button className="btn btn-primary" disabled={isSlotFull(slot) || isSubmitting} onClick={() => bookClinic(slot)}>
                    {isSubmitting ? "…" : "Join"}
                  </button>
                </div>
              </div>
            </div>
          ))}
        </>
      )}
    </>
  );
}
