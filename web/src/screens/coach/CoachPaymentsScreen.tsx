import { useMemo, useState } from "react";
import { displayDate, displayTime, isSessionOver, paymentStatusDisplayName, type Booking } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { PayNowQR } from "../../components/PayNowQR";

/// Web counterpart to the coach half of the Payments tab in
/// claude-design/project/BookMyClass App.dc.html. Stringing-job payments
/// live on the Stringing tab instead of being merged in here (the mock
/// combines both into one list) — keeps each tab's payment actions next to
/// the thing they're about, and avoids a heterogeneous session/stringing
/// row type. Once a session is over and still unpaid, it's labelled
/// "Pending payment" — see isSessionOver in packages/shared.
export function CoachPaymentsScreen() {
  const { bookings, markBookingPaid } = useAppStore();
  const [studentFilter, setStudentFilter] = useState<string>("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const dueSessions = useMemo(
    () => bookings.filter((b) => (b.status === "confirmed" || b.status === "completed") && isSessionOver(b)),
    [bookings]
  );
  const students = useMemo(() => [...new Set(dueSessions.map((b) => b.student?.full_name).filter((n): n is string => !!n))], [dueSessions]);
  const inScope = (b: Booking) => studentFilter === "all" || b.student?.full_name === studentFilter;

  const pending = dueSessions.filter((b) => inScope(b) && b.payment_status !== "paid" && b.payment_status !== "cancelled");
  const completed = dueSessions.filter((b) => inScope(b) && b.payment_status === "paid");
  const pendingTotal = pending.reduce((sum, b) => sum + b.price, 0);

  async function onConfirm(booking: Booking) {
    setBusyId(booking.id);
    await markBookingPaid(booking);
    setBusyId(null);
  }

  function title(b: Booking) {
    return `Coaching session · ${b.slot ? displayTime(b.slot.start_time) : ""}`;
  }
  function subLine(b: Booking) {
    return `${b.student?.full_name ?? "—"} · ${b.slot ? displayDate(b.slot.date) : ""}`;
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Payments</h1>
      <p className="text-muted" style={{ margin: "6px 0 24px", fontSize: 14.5 }}>
        Pick a student to review their payment history.
      </p>

      <div className="row-wrap" style={{ marginBottom: 22 }}>
        {["all", ...students].map((name) => (
          <button key={name} type="button" className={`btn ${studentFilter === name ? "btn-primary" : "btn-outline"}`} onClick={() => setStudentFilter(name)}>
            {name === "all" ? "All students" : name}
          </button>
        ))}
      </div>

      <h3 style={{ fontSize: 16, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 10 }}>
        Pending
        {pendingTotal > 0 && <span className="badge badge-coral">${pendingTotal} due</span>}
      </h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
        {pending.length === 0 && <p className="text-faint">No pending payments.</p>}
        {pending.map((b) => {
          const busy = busyId === b.id;
          return (
            <div key={b.id} className="card">
              <div className="row-wrap" style={{ alignItems: "center" }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>{title(b)}</p>
                  <p className="text-muted">{subLine(b)}</p>
                </div>
                <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 17 }}>${b.price}</span>
                <span className={`badge ${b.payment_status === "awaiting_confirmation" ? "badge-info" : "badge-warning"}`}>
                  {b.payment_status === "awaiting_confirmation" ? "Student marked paid" : "Awaiting student payment"}
                </span>
              </div>
              {b.payment_status === "awaiting_confirmation" && (
                <button type="button" className="btn btn-dark" style={{ marginTop: 14, alignSelf: "flex-start" }} disabled={busy} onClick={() => onConfirm(b)}>
                  Confirm payment received
                </button>
              )}
            </div>
          );
        })}
      </div>

      <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Completed</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {completed.length === 0 && <p className="text-faint">No completed payments yet.</p>}
        {completed.map((b) => (
          <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: 1, minWidth: 160 }}>
              <p style={{ fontWeight: 700, fontSize: 15 }}>{title(b)}</p>
              <p className="text-muted">{subLine(b)}</p>
            </div>
            <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 16 }}>${b.price}</span>
            <span className="badge badge-success">{paymentStatusDisplayName.paid}</span>
          </div>
        ))}
      </div>

      <div className="card" style={{ marginTop: 26, alignItems: "center", textAlign: "center" }}>
        <p className="card-title">Your PayNow QR</p>
        <PayNowQR size={140} />
        <p className="text-faint">Shown to students at checkout — amount isn't encoded, students enter it themselves.</p>
      </div>
    </>
  );
}
