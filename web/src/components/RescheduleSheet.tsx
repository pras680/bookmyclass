import { useMemo, useState } from "react";
import {
  bookingsExcludingReschedule,
  busyHoursAsOccupancy,
  dateOnlyFromDate,
  displayDate,
  displayTime,
  hourAvailability,
  openRescheduleRequest,
  secondsSinceMidnight,
  type Booking,
  type HourAvailability,
} from "@bookmyclass/shared";
import { useAppStore } from "../state/AppStore";

const MAX_HOURS = 6;

function hourLabel(hour: number): string {
  return displayTime(`${String(hour % 24).padStart(2, "0")}:00:00`);
}

function slotHours(booking: Booking | null): number[] {
  if (!booking?.slot) return [];
  const start = Math.floor(secondsSinceMidnight(booking.slot.start_time) / 3600);
  const end = Math.floor(secondsSinceMidnight(booking.slot.end_time) / 3600);
  return Array.from({ length: end - start }, (_, i) => start + i);
}

/// Student "Move your lesson" sheet — the design in the Reschedule Flow
/// canvas (Claude Design). A confirmed lesson gets a *request* for the new
/// time while the original stays booked (reschedule_booking); a pending one
/// is moved directly. `booking` may be the original or its open request —
/// either way the sheet works against the original, since that's what the
/// server re-proposes against.
export function RescheduleSheet({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const store = useAppStore();
  const original = booking.rescheduled_from
    ? store.bookings.find((b) => b.id === booking.rescheduled_from) ?? booking
    : booking;
  const openRequest = openRescheduleRequest(store.bookings, original);
  const isProposal = original.status === "confirmed";
  const coachName = store.coachProfile?.full_name ?? "Your coach";

  const days = useMemo(() => {
    const out: Date[] = [];
    const now = new Date();
    for (let i = 0; i < 14; i++) {
      const d = new Date(now);
      d.setDate(now.getDate() + i);
      d.setHours(0, 0, 0, 0);
      out.push(d);
    }
    return out;
  }, []);

  const originalDay = original.slot?.date ?? dateOnlyFromDate(days[0]);
  const originalHours = slotHours(original);
  const [day, setDay] = useState<string>(days.some((d) => dateOnlyFromDate(d) === originalDay) ? originalDay : dateOnlyFromDate(days[0]));
  const [selected, setSelected] = useState<number[]>(day === originalDay ? originalHours : []);
  const [locationText, setLocationText] = useState(original.slot?.location_text ?? "");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);

  // The original's (and its open request's) hours are free to pick —
  // the server ignores the booking being moved when checking conflicts.
  const otherBookings = useMemo(
    () => [
      ...bookingsExcludingReschedule(store.bookings, original),
      ...busyHoursAsOccupancy(store.busyHours, [original.id, ...(openRequest ? [openRequest.id] : [])]),
    ],
    [store.bookings, store.busyHours, original, openRequest]
  );

  // Package hours available to the new time: what's left, plus whatever
  // gets handed back first (an open request is withdrawn; a pending
  // original is moved, so its own hours come back too).
  const pkg = original.package_id ? store.studentPackages.find((p) => p.id === original.package_id) ?? null : null;
  const freePackageHours = pkg
    ? pkg.remaining_hours + (openRequest?.package_hours_consumed ?? 0) + (isProposal ? 0 : original.package_hours_consumed ?? 0)
    : null;
  const maxHours = freePackageHours != null ? Math.min(MAX_HOURS, freePackageHours) : MAX_HOURS;

  function availability(hour: number): HourAvailability | "current" {
    if (day === originalDay && originalHours.includes(hour)) return "current";
    return hourAvailability(day, hour, otherBookings, store.blockedHours, { clinicSlots: store.slots });
  }

  function pickDay(d: Date) {
    const next = dateOnlyFromDate(d);
    setDay(next);
    setSelected(next === originalDay ? originalHours : []);
    setFailed(false);
  }

  function pickHour(hour: number) {
    setFailed(false);
    setSelected((sel) => {
      const first = sel[0];
      const last = sel[sel.length - 1];
      if (sel.includes(hour)) {
        return sel.length > 1 && (hour === first || hour === last) ? sel.filter((h) => h !== hour) : [hour];
      }
      if (sel.length > 0 && (hour === first - 1 || hour === last + 1)) {
        return [...sel, hour].sort((a, b) => a - b);
      }
      return [hour];
    });
  }

  const n = selected.length;
  const unchanged = day === originalDay && n === originalHours.length && selected.every((h, i) => h === originalHours[i]);
  const tooLong = n > maxHours;
  const canSubmit = n > 0 && !unchanged && !tooLong && locationText.trim().length > 0 && !isSubmitting;
  const range = n ? `${hourLabel(selected[0])} – ${hourLabel(selected[n - 1] + 1)}` : "";

  async function submit() {
    if (!canSubmit) return;
    setIsSubmitting(true);
    const ok = await store.rescheduleBooking(original, day, selected[0], n, locationText.trim());
    setIsSubmitting(false);
    if (ok) onClose();
    else setFailed(true);
  }

  function slotClass(a: HourAvailability | "current", isSelected: boolean): string {
    if (isSelected) return "state-selected";
    switch (a) {
      case "current":
        return "state-current";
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

  function slotSub(a: HourAvailability | "current", isSelected: boolean): string {
    if (isSelected) return a === "current" ? "Keep" : "New time";
    switch (a) {
      case "current":
        return "Current time";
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

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <section className="sheet" role="dialog" aria-label="Move your lesson" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <div className="sheet-grabber" />
          <div className="row-between" style={{ alignItems: "center" }}>
            <h2 style={{ fontSize: 20 }}>Move your lesson</h2>
            <button type="button" className="icon-close" aria-label="Close" onClick={onClose}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
          <div className="invite-box" style={{ marginTop: 12 }}>
            <span className="sheet-kicker">Now</span>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>
              {original.slot ? `${displayDate(original.slot.date)} · ${displayTime(original.slot.start_time)} – ${displayTime(original.slot.end_time)}` : ""}
            </span>
          </div>
          {openRequest?.slot && (
            <p className="text-muted" style={{ marginTop: 8 }}>
              You've asked for {displayDate(openRequest.slot.date)} · {displayTime(openRequest.slot.start_time)} — picking a new time replaces that request.
            </p>
          )}
        </div>

        <div className="sheet-body">
          <div className="row-scroll">
            {days.map((d) => (
              <button key={d.toISOString()} type="button" className={`daychip ${dateOnlyFromDate(d) === day ? "active" : ""}`} onClick={() => pickDay(d)}>
                <span className="wd">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
                <span className="dn">{d.getDate()}</span>
              </button>
            ))}
          </div>

          <p className="text-muted">Tap a start time, then the next hours to make it longer.</p>

          <div className="slot-grid">
            {Array.from({ length: store.bookableHourRange.end - store.bookableHourRange.start }, (_, i) => store.bookableHourRange.start + i).map((hour) => {
              const a = availability(hour);
              const isSelected = selected.includes(hour);
              return (
                <button
                  key={hour}
                  type="button"
                  disabled={a === "past" || a === "booked" || a === "blocked"}
                  className={`slotbtn ${slotClass(a, isSelected)}`}
                  onClick={() => pickHour(hour)}
                >
                  <span className="lbl">{hourLabel(hour)}</span>
                  <span className="sub">{slotSub(a, isSelected)}</span>
                </button>
              );
            })}
          </div>

          <div className="field">
            <label htmlFor="reschedule-location">Location</label>
            <input id="reschedule-location" className="input" value={locationText} onChange={(e) => setLocationText(e.target.value)} />
          </div>

          {pkg ? (
            tooLong ? (
              <div className="note note-coral">
                <strong>Your pack can hold up to {maxHours} hr{maxHours === 1 ? "" : "s"}</strong>
                <span>
                  You picked {n}. Shorten the lesson to keep it on your {pkg.plan_name}
                  {isProposal ? " — the original keeps its hours until your coach decides." : "."}
                </span>
              </div>
            ) : (
              <div className="note note-success">
                <strong>Still paid from your {pkg.plan_name}</strong>
                <span>
                  {n === 0
                    ? "Pick a new time."
                    : isProposal
                      ? `Holds ${n} hr${n > 1 ? "s" : ""} while your coach decides — the original's hours come back if it's approved.`
                      : `Uses ${n} hr${n > 1 ? "s" : ""} · ${(freePackageHours ?? 0) - n} hrs left after this move.`}
                </span>
              </div>
            )
          ) : (
            n > 0 && (
              <div className="note note-neutral" style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <span>
                  {n} hr{n > 1 ? "s" : ""} × ${store.lessonHourlyRate} / hr
                  {original.price !== n * store.lessonHourlyRate ? ` · was $${original.price}` : ""}
                </span>
                <strong style={{ fontFamily: "var(--font-heading)", fontSize: 20 }}>${n * store.lessonHourlyRate}</strong>
              </div>
            )
          )}

          <div className="note note-warning" style={{ flexDirection: "row", gap: 10 }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true" style={{ flex: "none", marginTop: 1 }}>
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16.5v.5" />
            </svg>
            <span>
              {isProposal
                ? `${coachName} needs to approve the new time. Your current booking stays in place until then — if it's declined, you can keep it or cancel it.`
                : `This replaces your pending request — ${coachName} will review the new time instead.`}
            </span>
          </div>

          {failed && store.errorMessage && <p className="error-banner" style={{ fontSize: 12.5 }}>{store.errorMessage}</p>}
        </div>

        <div className="sheet-foot">
          <p className="text-muted" style={{ textAlign: "center" }}>
            {n === 0 ? "Pick a new time" : unchanged ? "That's your current time" : `${displayDate(day)} · ${range}`}
          </p>
          <button type="button" className="btn btn-primary btn-block" style={{ padding: 14, fontSize: 14.5 }} disabled={!canSubmit} onClick={submit}>
            {isSubmitting ? "Sending…" : isProposal ? "Request new time" : "Move request"}
          </button>
        </div>
      </section>
    </div>
  );
}
