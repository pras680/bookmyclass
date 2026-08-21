import { useMemo, useState } from "react";
import { dateOnlyFromDate, displayDate, displayTime, slotLocationDisplay, type Booking } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Coach/CoachOverviewView.swift,
/// with the iOS app's separate Approvals tab folded in here (pending
/// requests) since that screen isn't ported yet. Recent-activity feed and
/// outstanding-balance stat aren't ported yet.
export function CoachOverviewScreen() {
  const { bookings, approveBooking, rejectBooking } = useAppStore();
  const [busyId, setBusyId] = useState<string | null>(null);

  const today = dateOnlyFromDate(new Date());

  const pending = useMemo(() => bookings.filter((b) => b.status === "pending"), [bookings]);
  const todaysConfirmed = useMemo(
    () => bookings.filter((b) => b.status === "confirmed" && b.slot?.date === today),
    [bookings, today]
  );
  const revenueThisWeek = useMemo(() => {
    const now = new Date();
    const weekAgo = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
    return bookings
      .filter((b) => b.paid && b.paid_at && new Date(b.paid_at) >= weekAgo)
      .reduce((sum, b) => sum + b.price, 0);
  }, [bookings]);

  async function respond(booking: Booking, approve: boolean) {
    setBusyId(booking.id);
    await (approve ? approveBooking(booking) : rejectBooking(booking));
    setBusyId(null);
  }

  return (
    <>
      <div style={{ display: "flex", gap: "var(--space-2)" }}>
        <div className="card" style={{ flex: 1 }}>
          <span className="text-muted">Sessions today</span>
          <p className="card-title">{todaysConfirmed.length}</p>
        </div>
        <div className="card" style={{ flex: 1 }}>
          <span className="text-muted">Revenue this week</span>
          <p className="card-title">${revenueThisWeek}</p>
        </div>
      </div>

      <p className="card-title">Pending approval</p>
      {pending.length === 0 && <span className="text-muted">No pending requests.</span>}
      {pending.map((b) => (
        <div className="card" key={b.id}>
          <div className="row-between">
            <div>
              <p className="card-title">{b.student?.full_name ?? "A student"}</p>
              {b.slot && (
                <span className="text-muted">
                  {displayDate(b.slot.date)} · {displayTime(b.slot.start_time)}
                </span>
              )}
              {b.slot && slotLocationDisplay(b.slot) && <div className="text-muted">{slotLocationDisplay(b.slot)}</div>}
            </div>
            <p className="card-title">${b.price}</p>
          </div>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <button className="btn btn-primary" disabled={busyId === b.id} onClick={() => respond(b, true)}>
              Approve
            </button>
            <button className="btn btn-secondary" disabled={busyId === b.id} onClick={() => respond(b, false)}>
              Decline
            </button>
          </div>
        </div>
      ))}

      <p className="card-title">Today's schedule</p>
      {todaysConfirmed.length === 0 && <span className="text-muted">Nothing confirmed for today yet.</span>}
      {todaysConfirmed.map((b) => (
        <div className="card" key={b.id}>
          <p className="card-title">{b.student?.full_name ?? "A student"}</p>
          {b.slot && (
            <span className="text-muted">
              {displayTime(b.slot.start_time)} – {displayTime(b.slot.end_time)}
            </span>
          )}
          {b.slot && slotLocationDisplay(b.slot) && <div className="text-muted">{slotLocationDisplay(b.slot)}</div>}
        </div>
      ))}
    </>
  );
}
