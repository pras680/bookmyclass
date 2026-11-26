import { useMemo, useState } from "react";
import { dateOnlyFromDate, displayDate, displayTime, slotLocationDisplay, slotSpotsLabel, type Booking, type HourAvailability, type Slot } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { CreateClinicDialog } from "../../components/CreateClinicDialog";

/// Web counterpart to the coach half of the Schedule tab in
/// claude-design/project/BookMyClass App.dc.html. The mock's Schedule tab
/// has no pending-approvals review UI (its simulated backend books
/// directly, no approve/decline step) — folded in here as a section above
/// the availability grid instead of a separate Overview tab, since the new
/// design's nav has no Overview tab and real bookings do need coach
/// approval (book_lesson_hours creates 'pending' rows).
export function CoachScheduleScreen() {
  const store = useAppStore();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [isClinicDialogOpen, setIsClinicDialogOpen] = useState(false);
  const [editingClinic, setEditingClinic] = useState<Slot | null>(null);
  const [cancellingClinic, setCancellingClinic] = useState<Slot | null>(null);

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
    setMessage(null);
  }

  function slotClass(availability: HourAvailability): string {
    switch (availability) {
      case "past":
        return "state-past";
      case "booked":
        return "state-booked";
      case "blocked":
        return "state-blocked-coach";
      default:
        return "state-open-coach";
    }
  }

  function statusLabel(availability: HourAvailability): string {
    switch (availability) {
      case "past":
        return "Past";
      case "booked":
        return "Booked";
      case "blocked":
        return "Blocked · tap to reopen";
      default:
        return "Open · tap to block";
    }
  }

  async function toggleHour(hour: number) {
    const availability = store.hourAvailability(selectedDay, hour);
    if (availability === "open") {
      setIsSubmitting(true);
      await store.blockHour(selectedDay, hour);
      setIsSubmitting(false);
    } else if (availability === "blocked") {
      const row = store.blockedHours.find((b) => b.date === selectedDay && b.start_hour === hour);
      if (!row) return;
      setIsSubmitting(true);
      await store.unblockHour(row);
      setIsSubmitting(false);
    }
  }

  async function blockFullDay() {
    setIsSubmitting(true);
    for (let hour = store.bookableHourRange.start; hour < store.bookableHourRange.end; hour++) {
      if (store.hourAvailability(selectedDay, hour) === "open") {
        await store.blockHour(selectedDay, hour);
      }
    }
    setIsSubmitting(false);
    setMessage("Full day blocked.");
  }

  const clinicSlots = useMemo(
    () =>
      store.slots
        .filter((s) => s.date === selectedDay && s.type === "clinic" && !s.cancelled_at)
        .sort((a, b) => a.start_time.localeCompare(b.start_time)),
    [store.slots, selectedDay]
  );

  const pending = useMemo(() => store.bookings.filter((b) => b.status === "pending"), [store.bookings]);

  async function respond(booking: Booking, approve: boolean) {
    setIsSubmitting(true);
    await (approve ? store.approveBooking(booking) : store.rejectBooking(booking));
    setIsSubmitting(false);
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Your availability</h1>
      <p className="text-muted" style={{ margin: "6px 0 28px", fontSize: 14.5 }}>
        Pick a day, then tap slots to open or block them.
      </p>

      {pending.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 10 }}>
            Pending requests <span className="badge badge-coral">{pending.length}</span>
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
            {pending.map((b) => {
              const original = b.rescheduled_from ? store.bookings.find((o) => o.id === b.rescheduled_from) ?? null : null;
              return (
              <div key={b.id} className="card">
                <div className="row-between">
                  <div>
                    <p style={{ fontWeight: 700, fontSize: 15, display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {b.student?.full_name ?? "A student"}
                      {b.rescheduled_from && <span className="badge badge-warning">Reschedule</span>}
                    </p>
                    {b.slot && (
                      <p className="text-muted">
                        {displayDate(b.slot.date)} · {displayTime(b.slot.start_time)}
                      </p>
                    )}
                    {b.slot && slotLocationDisplay(b.slot) && <p className="text-muted">{slotLocationDisplay(b.slot)}</p>}
                    {b.dependent && <p className="text-muted">For {b.dependent.full_name}</p>}
                    {original?.slot && (
                      <p className="text-muted">
                        Moving from {displayDate(original.slot.date)} · {displayTime(original.slot.start_time)} — stays booked unless you approve
                      </p>
                    )}
                  </div>
                  <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 17 }}>${b.price}</span>
                </div>
                <div className="row-wrap" style={{ marginTop: 8 }}>
                  <button type="button" className="btn btn-primary" disabled={isSubmitting} onClick={() => respond(b, true)}>
                    Approve
                  </button>
                  <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => respond(b, false)}>
                    Decline
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        </>
      )}

      <div className="row-scroll">
        {days.map((d, i) => (
          <button key={i} type="button" className={`daychip ${dateOnlyFromDate(d) === selectedDay ? "active" : ""}`} onClick={() => selectDay(d)}>
            <span className="wd">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
            <span className="dn">{d.getDate()}</span>
          </button>
        ))}
      </div>

      <div className="row-between" style={{ marginTop: 24, alignItems: "center" }}>
        <p className="text-muted">Tap a slot to toggle it open or blocked for students.</p>
        <button type="button" className="btn btn-coral-soft" disabled={isSubmitting} onClick={blockFullDay}>
          Block full day
        </button>
      </div>

      <div className="slot-grid" style={{ marginTop: 16 }}>
        {Array.from({ length: store.bookableHourRange.end - store.bookableHourRange.start }, (_, i) => store.bookableHourRange.start + i).map((hour) => {
          const availability = store.hourAvailability(selectedDay, hour);
          return (
            <button
              key={hour}
              type="button"
              disabled={availability === "past" || availability === "booked" || isSubmitting}
              className={`slotbtn ${slotClass(availability)}`}
              onClick={() => toggleHour(hour)}
            >
              <span className="lbl">{hourLabel(hour)}</span>
              <span className="sub">{statusLabel(availability)}</span>
            </button>
          );
        })}
      </div>

      {message && <p className="success-banner" style={{ marginTop: 16 }}>{message}</p>}

      <div className="row-between" style={{ margin: "32px 0 12px", alignItems: "center" }}>
        <h3 style={{ fontSize: 16 }}>Group clinics on {displayDate(selectedDay)}</h3>
        <button type="button" className="btn btn-outline" onClick={() => setIsClinicDialogOpen(true)}>
          + Add clinic
        </button>
      </div>
      {clinicSlots.length === 0 && <p className="text-faint">No clinics scheduled this day.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {clinicSlots.map((slot) => (
          <div key={slot.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: 1, minWidth: 160 }}>
              <p style={{ fontWeight: 700, fontSize: 15 }}>
                {displayTime(slot.start_time)} – {displayTime(slot.end_time)}
              </p>
              <p className="text-muted">{slotLocationDisplay(slot) ?? "Group clinic"}</p>
            </div>
            <span className={`badge ${slot.booked_count >= slot.capacity ? "badge-coral" : "badge-info"}`}>{slotSpotsLabel(slot)}</span>
            {store.waitlistEntries.some((w) => w.slot_id === slot.id) && (
              <span className="badge badge-warning">{store.waitlistEntries.filter((w) => w.slot_id === slot.id).length} waiting</span>
            )}
            <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 17 }}>${slot.price}</span>
            <div className="row-wrap" style={{ flexBasis: "100%" }}>
              <button type="button" className="btn btn-outline" disabled={isSubmitting} onClick={() => setEditingClinic(slot)}>
                Edit
              </button>
              <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => setCancellingClinic(slot)}>
                Cancel clinic
              </button>
            </div>
          </div>
        ))}
      </div>

      {isClinicDialogOpen && <CreateClinicDialog date={selectedDay} onClose={() => setIsClinicDialogOpen(false)} />}
      {editingClinic && <CreateClinicDialog date={selectedDay} slot={editingClinic} onClose={() => setEditingClinic(null)} />}
      {cancellingClinic && (
        <div className="dialog-backdrop" onClick={() => setCancellingClinic(null)}>
          <div className="dialog" role="alertdialog" aria-label="Cancel clinic" onClick={(e) => e.stopPropagation()}>
            <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 19 }}>Cancel this clinic?</p>
            <p className="text-muted" style={{ marginTop: 8 }}>
              {displayDate(cancellingClinic.date)} · {displayTime(cancellingClinic.start_time)}
              {cancellingClinic.booked_count > 0
                ? ` — ${cancellingClinic.booked_count} booked player${cancellingClinic.booked_count > 1 ? "s" : ""} will be told it's off. Sort out any payments with them directly.`
                : " — nobody has booked it yet."}
            </p>
            <button
              type="button"
              className="btn btn-danger-outline btn-block"
              style={{ marginTop: 18, padding: 12 }}
              disabled={isSubmitting}
              onClick={async () => {
                setIsSubmitting(true);
                const ok = await store.cancelClinic(cancellingClinic);
                setIsSubmitting(false);
                if (ok) setCancellingClinic(null);
              }}
            >
              Cancel clinic
            </button>
            <button type="button" className="btn btn-outline btn-block" style={{ marginTop: 8, padding: 11 }} onClick={() => setCancellingClinic(null)}>
              Keep it
            </button>
          </div>
        </div>
      )}
    </>
  );
}
