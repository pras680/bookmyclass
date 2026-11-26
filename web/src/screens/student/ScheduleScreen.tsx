import { useMemo, useState } from "react";
import {
  asLocalDate,
  contiguousRuns,
  dateOnlyFromDate,
  displayDate,
  displayTime,
  isBookingCancellable,
  isBookingReschedulable,
  isPackageUsable,
  isSlotFull,
  isSlotGroup,
  isSlotPast,
  openRescheduleRequest,
  packageCancelNeedsApproval,
  slotLocationDisplay,
  slotSpotsLabel,
  weekdayName,
  type Booking,
  type HourAvailability,
  type Slot,
} from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { NotLinkedToCoachCard } from "../../components/NotLinkedToCoachCard";
import { RescheduleSheet } from "../../components/RescheduleSheet";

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
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [rescheduling, setRescheduling] = useState<Booking | null>(null);
  const [dependentId, setDependentId] = useState<string | null>(null);
  const [weekly, setWeekly] = useState(false);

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
    setSelectedPackageId(null);
    setWeekly(false);
    setMessage(null);
  }

  function toggleHour(hour: number) {
    setSelectedHours((prev) => (prev.includes(hour) ? prev.filter((h) => h !== hour) : [...prev, hour].sort((a, b) => a - b)));
  }

  // Packages usable for the *current* selection — a package with 2 hours
  // left can't cover a 3-hour selection, so it drops off the list as the
  // student adds more hours rather than letting them submit and partially
  // fail partway through the per-hour loop below.
  const usablePackages = useMemo(
    () => store.studentPackages.filter((p) => isPackageUsable(p, selectedHours.length)),
    [store.studentPackages, selectedHours.length]
  );
  const selectedPackage = usablePackages.find((p) => p.id === selectedPackageId) ?? null;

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

  // One booking per contiguous run of picked hours (book_lesson_hours takes
  // a start + count): 9, 10 and 14 -> a 2-hour lesson at 9 and one at 2 PM.
  const runs = useMemo(() => contiguousRuns(selectedHours), [selectedHours]);
  const sessionsLabel = `${runs.length} session${runs.length > 1 ? "s" : ""}`;
  const weekday = weekdayName(asLocalDate(selectedDay).getDay());

  async function submitBooking() {
    const trimmed = locationText.trim();
    if (!trimmed || runs.length === 0) return;
    setIsSubmitting(true);
    let allOk = true;
    for (const run of runs) {
      const ok = await store.bookLessonHours(selectedDay, run.start, run.count, trimmed, selectedPackage?.id, dependentId);
      if (!ok) allOk = false;
      else if (weekly) {
        const ruleOk = await store.createRecurringRule({
          dayOfWeek: asLocalDate(selectedDay).getDay(),
          startHour: run.start,
          numHours: run.count,
          locationText: trimmed,
        });
        if (!ruleOk) allOk = false;
      }
    }
    setIsSubmitting(false);
    if (allOk) {
      setSelectedHours([]);
      setLocationText("");
      setSelectedPackageId(null);
      setWeekly(false);
      setMessage(
        `Requested ${sessionsLabel} — your coach will review it.` +
          (weekly ? ` It'll repeat every ${weekday}; each week's request is sent two weeks ahead.` : "")
      );
    }
  }

  const clinicSlots = useMemo(() => store.slots.filter((s) => s.date === selectedDay && s.type === "clinic" && !s.cancelled_at), [store.slots, selectedDay]);

  async function joinClinic(slot: Slot) {
    setIsSubmitting(true);
    await store.book(slot, dependentId);
    setIsSubmitting(false);
  }

  async function joinWaitlist(slot: Slot) {
    setIsSubmitting(true);
    await store.joinWaitlist(slot, dependentId);
    setIsSubmitting(false);
  }

  async function run(action: () => Promise<boolean>) {
    setIsSubmitting(true);
    await action();
    setIsSubmitting(false);
  }

  const activeRules = store.recurringRules.filter((r) => r.active);

  // A pending reschedule request is shown on its original's card, not as
  // a card of its own — unless the original is gone (then it stands alone).
  const upcoming = useMemo(() => {
    const active = store.bookings.filter(
      (b) => (b.status === "pending" || b.status === "confirmed") && !isSlotPast(b.slot ?? { date: "", start_time: "" })
    );
    const activeIds = new Set(active.map((b) => b.id));
    return active
      .filter((b) => !(b.rescheduled_from && b.status === "pending" && activeIds.has(b.rescheduled_from)))
      .sort((a, b) => `${a.slot?.date}${a.slot?.start_time}`.localeCompare(`${b.slot?.date}${b.slot?.start_time}`));
  }, [store.bookings]);

  async function onKeep(booking: Booking) {
    setIsSubmitting(true);
    await store.dismissRescheduleDecline(booking);
    setIsSubmitting(false);
  }

  async function onCancel(booking: Booking) {
    setIsSubmitting(true);
    await store.cancelBooking(booking);
    setIsSubmitting(false);
  }

  if (!store.isLinkedToCoach) {
    return (
      <>
        <h1 style={{ fontSize: 28 }}>Book a session</h1>
        <NotLinkedToCoachCard />
      </>
    );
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
          <label htmlFor="schedule-location">Location</label>
          <input id="schedule-location" className="input" value={locationText} onChange={(e) => setLocationText(e.target.value)} placeholder="e.g. Riverside Tennis Club" />
        </div>
      )}

      {selectedHours.length > 0 && (
        <div className="field" style={{ marginTop: 14, maxWidth: 360 }}>
          <label className="check-row">
            <input type="checkbox" checked={weekly} onChange={(e) => setWeekly(e.target.checked)} />
            Repeat every {weekday}
          </label>
          {weekly && (
            <p className="text-faint" style={{ fontSize: 12.5, marginTop: 6 }}>
              Each week's lesson is requested automatically two weeks ahead and still needs your coach's approval.
            </p>
          )}
        </div>
      )}

      {store.dependents.length > 0 && (
        <div className="field" style={{ marginTop: 14, maxWidth: 360 }}>
          <label htmlFor="schedule-who">Who's playing?</label>
          <select id="schedule-who" className="input" value={dependentId ?? ""} onChange={(e) => setDependentId(e.target.value || null)}>
            <option value="">Me</option>
            {store.dependents.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>
        </div>
      )}

      {selectedHours.length > 0 && usablePackages.length > 0 && (
        <div className="field" style={{ marginTop: 14, maxWidth: 360 }}>
          <label>Pay with</label>
          <div className="row-wrap">
            <button type="button" className={`btn ${selectedPackageId === null ? "btn-primary" : "btn-outline"}`} onClick={() => setSelectedPackageId(null)}>
              Per session (${selectedHours.length * store.lessonHourlyRate})
            </button>
            {usablePackages.map((p) => (
              <button
                key={p.id}
                type="button"
                className={`btn ${selectedPackageId === p.id ? "btn-primary" : "btn-outline"}`}
                onClick={() => setSelectedPackageId(p.id)}
              >
                {p.plan_name} ({p.remaining_hours} hrs left)
              </button>
            ))}
          </div>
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
            : selectedPackage
              ? `Request ${sessionsLabel} — free (package)`
              : `Request ${sessionsLabel}`}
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
                {(() => {
                  const booked = store.bookings.some(
                    (b) => b.slot_id === slot.id && (b.status === "pending" || b.status === "confirmed") && (b.dependent_id ?? null) === dependentId
                  );
                  const entry = store.waitlistEntries.find((w) => w.slot_id === slot.id && (w.dependent_id ?? null) === dependentId);
                  if (booked) return <span className="badge badge-success">You're in</span>;
                  if (entry)
                    return (
                      <>
                        <span className="badge badge-warning">On waitlist</span>
                        <button type="button" className="btn btn-outline" disabled={isSubmitting} onClick={() => run(() => store.leaveWaitlist(entry))}>
                          Leave waitlist
                        </button>
                      </>
                    );
                  if (isSlotFull(slot))
                    return (
                      <button type="button" className="btn btn-outline" disabled={isSubmitting} onClick={() => joinWaitlist(slot)}>
                        Join waitlist
                      </button>
                    );
                  return (
                    <button type="button" className="btn btn-primary" disabled={isSubmitting} onClick={() => joinClinic(slot)}>
                      Join
                    </button>
                  );
                })()}
              </div>
            ))}
          </div>
        </>
      )}

      {activeRules.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Weekly bookings</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {activeRules.map((rule) => (
              <div key={rule.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>
                    Every {weekdayName(rule.day_of_week)} · {hourLabel(rule.start_hour)} – {hourLabel(rule.start_hour + rule.num_hours)}
                  </p>
                  <p className="text-muted">{rule.location_text}</p>
                </div>
                <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => run(() => store.stopRecurringRule(rule))}>
                  Stop repeating
                </button>
              </div>
            ))}
          </div>
          <p className="text-faint" style={{ fontSize: 12.5, marginTop: 8 }}>
            Stopping doesn't cancel lessons already requested — cancel those below.
          </p>
        </>
      )}

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Your upcoming sessions</h3>
      {upcoming.length === 0 && <p className="text-faint">No upcoming sessions yet.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {upcoming.map((b) => {
          const request = openRescheduleRequest(store.bookings, b);
          const declined = b.reschedule_status === "declined";
          const coachName = store.coachProfile?.full_name ?? "Your coach";
          return (
            <div key={b.id} className="card">
              <div className="row-between">
                <div>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>
                    {b.slot?.type === "clinic" ? "Group clinic" : "Private lesson"} · {b.slot ? displayTime(b.slot.start_time) : ""}
                  </p>
                  <p className="text-muted">{b.slot ? displayDate(b.slot.date) : ""}</p>
                  {b.slot && slotLocationDisplay(b.slot) && <p className="text-muted">{slotLocationDisplay(b.slot)}</p>}
                  {b.dependent && <p className="text-muted">For {b.dependent.full_name}</p>}
                  {b.slot?.meeting_link && (
                    <a href={b.slot.meeting_link} target="_blank" rel="noreferrer" style={{ fontSize: 13, fontWeight: 600 }}>
                      Join video call
                    </a>
                  )}
                </div>
                <div className="stack-end">
                  <span className={`badge ${b.status === "pending" ? "badge-warning" : "badge-info"}`}>
                    {b.status === "pending" ? (b.rescheduled_from ? "Reschedule pending" : "Pending") : "Confirmed"}
                  </span>
                  {b.package_id && <span className="badge badge-success">Package</span>}
                </div>
              </div>

              {request?.slot ? (
                <>
                  <div className="note note-warning">
                    <strong>
                      New time requested: {displayDate(request.slot.date)} · {displayTime(request.slot.start_time)} – {displayTime(request.slot.end_time)}
                    </strong>
                    <span>Waiting for {coachName}. This booking stays on until they decide.</span>
                  </div>
                  <div className="row-wrap">
                    <button type="button" className="btn btn-outline" disabled={isSubmitting} onClick={() => setRescheduling(b)}>
                      Change new time
                    </button>
                    <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => onCancel(request)}>
                      Withdraw request
                    </button>
                  </div>
                </>
              ) : declined ? (
                <>
                  <div className="note note-danger">
                    <strong>{coachName} couldn't do the new time</strong>
                    <span>This booking is still on. Keep it, or cancel it free of charge.</span>
                  </div>
                  <div className="row-wrap">
                    <button type="button" className="btn btn-primary" disabled={isSubmitting} onClick={() => onKeep(b)}>
                      Keep this booking
                    </button>
                    <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => onCancel(b)}>
                      {packageCancelNeedsApproval(b) ? "Cancel (coach confirms refund)" : "Cancel booking"}
                    </button>
                  </div>
                </>
              ) : isBookingCancellable(b) ? (
                <div className="row-wrap">
                  {isBookingReschedulable(b) && (
                    <button type="button" className="btn btn-primary" disabled={isSubmitting} onClick={() => setRescheduling(b)}>
                      Reschedule
                    </button>
                  )}
                  <button type="button" className="btn btn-danger-outline" disabled={isSubmitting} onClick={() => onCancel(b)}>
                    {b.status === "pending" ? "Withdraw request" : packageCancelNeedsApproval(b) ? "Cancel (coach confirms refund)" : "Cancel booking"}
                  </button>
                </div>
              ) : (
                <span className="badge badge-neutral" style={{ alignSelf: "flex-start" }}>
                  Within 24h
                </span>
              )}
            </div>
          );
        })}
      </div>

      {rescheduling && <RescheduleSheet booking={rescheduling} onClose={() => setRescheduling(null)} />}
    </>
  );
}
