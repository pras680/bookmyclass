import { useMemo, useState } from "react";
import {
  dateOnlyFromDate,
  displayDate,
  displayTime,
  isBookingCancellable,
  isSlotFull,
  isSlotGroup,
  isSlotPast,
  slotLocationDisplay,
  slotSpotsLabel,
  type Booking,
  type HourAvailability,
  type Slot,
} from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to the student half of the Schedule tab in
/// claude-design/project/BookMyClass App.dc.html. Two deviations from the
/// mock, both required by the real backend: a location text field appears
/// once hours are selected (book_lesson_hours requires one), and each
/// selected hour is submitted as its own booking request rather than one
/// contiguous range (the mock allows picking any combination of hours; the
/// real RPC only takes a single contiguous start+count, so non-contiguous
/// selections become one request per hour). Group clinics and the
/// student's own upcoming bookings (with cancel) aren't in the mock at all
/// — kept here as secondary sections so that existing functionality isn't
/// silently dropped by the redesign.
export function StudentScheduleScreen() {
  const store = useAppStore();
  const [selectedHours, setSelectedHours] = useState<number[]>([]);
  const [locationText, setLocationText] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const days = useMemo(() => {
    const out: Date[] = [];
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() + i);
      d.setHours(0, 0, 0, 0);
      out.push(d);
    }
    return out;
  }, []);

  const selectedDay = dateOnlyFromDate(store.selectedDate);
  const hourLabel = (hour: number) => displayTime(`${String(hour % 24).padStart(2, "0")}:00:00`);

  function selectDay(d: Date) {
    store.setSelectedDate(d);
    setSelectedHours([]);
    setMessage(null);
  }

  function toggleHour(hour: number) {
    setSelectedHours((prev) => (prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour].sort((a, b) => a - b)));
  }

  function slotClass(availability: HourAvailability, isSelected: boolean): string {
    if (isSelected) return "state-selected";
    switch (availability) {
      case "past":
        return "state-past";
      case "booked":
        return "state-booked";
      case "blocked":
        return "state-blocked-student";
      default:
        return "state-available";
    }
  }

  function statusLabel(availability: HourAvailability, isSelected: boolean): string {
    if (isSelected) return "Selected";
    switch (availability) {
      case "past":
        return "Past";
      case "booked":
        return "Booked";
      case "blocked":
        return "Unavailable";
      default:
        return "Available";
    }
  }

  async function submitBooking() {
    const trimmed = locationText.trim();
    if (!trimmed || selectedHours.length === 0) return;
    setIsSubmitting(true);
    // One RPC call per selected hour — see file header for why.
    let allOk = true;
    for (const hour of selectedHours) {
      const ok = await store.bookLessonHours(selectedDay, hour, 1, trimmed);
      if (!ok) allOk = false;
    }
    setIsSubmitting(false);
    if (allOk) {
      setSelectedHours([]);
      setLocationText("");
      setMessage(`Requested ${selectedHours.length} session${selectedHours.length > 1 ? "s" : ""} — your coach will review it.`);
    }
  }

  const clinicSlots = useMemo(() => store.slots.filter((s) => s.date === selectedDay && s.type === "clinic"), [store.slots, selectedDay]);

  async function joinClinic(slot: Slot) {
    setIsSubmitting(true);
    await store.book(slot);
    setIsSubmitting(false);
  }

  const upcoming = useMemo(
    () =>
      store.bookings
        .filter((b) => (b.status === "pending" || b.status === "confirmed") && !isSlotPast(b.slot ?? { date: "", start_time: "" }))
        .sort((a, b) => `${a.slot?.date}${a.slot?.start_time}`.localeCompare(`${b.slot?.date}${b.slot?.start_time}`)),
    [store.bookings]
  );

  async function onCancel(booking: Booking) {
    setIsSubmitting(true);
    await store.cancelBooking(booking);
    setIsSubmitting(false);
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Book a session</h1>
      <p className="text-muted" style={{ margin: "6px 0 28px", fontSize: 14.5 }}>
        Pick a day and select open time slots to request a session.
      </p>

      <div className="row-scroll">
        {days.map((d, i) => (
          <button key={i} type="button" className={`daychip ${dateOnlyFromDate(d) === selectedDay ? "active" : ""}`} onClick={() => selectDay(d)}>
            <span className="wd">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
            <span className="dn">{d.getDate()}</span>
          </button>
        ))}
      </div>

      <p className="text-muted" style={{ margin: "24px 0 0" }}>
        Select one or more open slots, then submit your booking request.
      </p>

      <div className="slot-grid" style={{ marginTop: 16 }}>
        {Array.from({ length: store.bookableHourRange.end - store.bookableHourRange.start }, (_, i) => store.bookableHourRange.start + i).map((hour) => {
          const availability = store.hourAvailability(selectedDay, hour);
          const isSelected = selectedHours.includes(hour);
          return (
            <button
              key={hour}
              type="button"
              disabled={availability !== "open"}
              className={`slotbtn ${slotClass(availability, isSelected)}`}
              onClick={() => toggleHour(hour)}
            >
              <span className="lbl">{hourLabel(hour)}</span>
              <span className="sub">{statusLabel(availability, isSelected)}</span>
            </button>
          );
        })}
      </div>

      {selectedHours.length > 0 && (
        <div className="field" style={{ marginTop: 16, maxWidth: 360 }}>
          <label>Location</label>
          <input className="input" value={locationText} onChange={(e) => setLocationText(e.target.value)} placeholder="e.g. Riverside Tennis Club" />
        </div>
      )}

      <button
        type="button"
        className="btn btn-primary"
        style={{ marginTop: 24, padding: "13px 26px", fontSize: 14.5 }}
        disabled={selectedHours.length === 0 || !locationText.trim() || isSubmitting}
        onClick={submitBooking}
      >
        {selectedHours.length === 0
          ? "Select slots to continue"
          : isSubmitting
            ? "Submitting…"
            : `Request ${selectedHours.length} session${selectedHours.length > 1 ? "s" : ""}`}
      </button>

      {message && <p className="success-banner" style={{ marginTop: 16 }}>{message}</p>}

      {clinicSlots.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Group clinics on {displayDate(selectedDay)}</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {clinicSlots.map((slot) => (
              <div key={slot.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>
                    {displayTime(slot.start_time)} – {displayTime(slot.end_time)}
                  </p>
                  <p className="text-muted">{slotLocationDisplay(slot) ?? "Group clinic"}</p>
                </div>
                {isSlotGroup(slot) && <span className="badge badge-info">{slotSpotsLabel(slot)}</span>}
                <button type="button" className="btn btn-primary" disabled={isSlotFull(slot) || isSubmitting} onClick={() => joinClinic(slot)}>
                  Join
                </button>
              </div>
            ))}
          </div>
        </>
      )}

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Your upcoming sessions</h3>
      {upcoming.length === 0 && <p className="text-faint">No upcoming sessions yet.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {upcoming.map((b) => (
          <div key={b.id} className="card">
            <div className="row-between">
              <div>
                <p style={{ fontWeight: 700, fontSize: 15 }}>
                  {b.slot?.type === "clinic" ? "Group clinic" : "Private lesson"} · {b.slot ? displayTime(b.slot.start_time) : ""}
                </p>
                <p className="text-muted">{b.slot ? displayDate(b.slot.date) : ""}</p>
                {b.slot && slotLocationDisplay(b.slot) && <p className="text-muted">{slotLocationDisplay(b.slot)}</p>}
              </div>
              <span className={`badge ${b.status === "pending" ? "badge-warning" : "badge-info"}`}>
                {b.status === "pending" ? "Pending" : "Confirmed"}
              </span>
            </div>
            {isBookingCancellable(b) ? (
              <button type="button" className="btn btn-danger-outline" style={{ alignSelf: "flex-start" }} disabled={isSubmitting} onClick={() => onCancel(b)}>
                {b.status === "pending" ? "Withdraw request" : "Cancel booking"}
              </button>
            ) : (
              <span className="badge badge-neutral" style={{ alignSelf: "flex-start" }}>
                Within 24h
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
