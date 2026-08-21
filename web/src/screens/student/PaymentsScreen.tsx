import { useMemo, useState } from "react";
import {
  canCancelPayment,
  canMarkPaymentAwaiting,
  displayDate,
  displayTime,
  isSessionOver,
  paymentStatusDisplayName,
  type Booking,
} from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { PayNowSheet } from "../../components/PayNowSheet";

/// Web counterpart to the student half of the Payments tab in
/// claude-design/project/BookMyClass App.dc.html — same Pending/Completed
/// sections, same "Pay now / Already paid / Class didn't happen" actions.
/// Only shows sessions whose payment is actually due (see isSessionOver) —
/// upcoming/not-yet-happened bookings live on the Schedule tab instead.
export function StudentPaymentsScreen() {
  const { bookings, markPaymentAwaiting, cancelPayment, coachProfile } = useAppStore();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payTarget, setPayTarget] = useState<Booking | null>(null);

  const dueSessions = useMemo(
    () => bookings.filter((b) => (b.status === "confirmed" || b.status === "completed") && isSessionOver(b)),
    [bookings]
  );
  const pending = dueSessions.filter((b) => b.payment_status === "unpaid" || b.payment_status === "awaiting_confirmation");
  const completed = dueSessions.filter((b) => b.payment_status === "paid");
  const cancelled = dueSessions.filter((b) => b.payment_status === "cancelled");

  async function onMarkPaid(b: Booking) {
    setBusyId(b.id);
    await markPaymentAwaiting(b);
    setBusyId(null);
  }
  async function onCancelPayment(b: Booking) {
    setBusyId(b.id);
    await cancelPayment(b);
    setBusyId(null);
  }

  function title(b: Booking) {
    return `Coaching session · ${b.slot ? displayTime(b.slot.start_time) : ""}`;
  }
  function subLine(b: Booking) {
    return `${b.slot ? displayDate(b.slot.date) : ""} · with ${coachProfile?.full_name ?? "your coach"}`;
  }
  function paymentBadgeClass(status: Booking["payment_status"]) {
    return status === "paid" ? "badge-success" : status === "awaiting_confirmation" ? "badge-info" : status === "cancelled" ? "badge-neutral" : "badge-warning";
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Payments</h1>
      <p className="text-muted" style={{ margin: "6px 0 24px", fontSize: 14.5 }}>
        Track what you owe and what you've paid.
      </p>

      <h3 style={{ fontSize: 16, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 10 }}>
        Pending
        {pending.length > 0 && (
          <span className="badge badge-coral">${pending.reduce((sum, b) => sum + b.price, 0)} due</span>
        )}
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
                <span className={`badge ${paymentBadgeClass(b.payment_status)}`}>{paymentStatusDisplayName[b.payment_status]}</span>
              </div>
              {canMarkPaymentAwaiting(b) && (
                <div className="row-wrap" style={{ marginTop: 14 }}>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setPayTarget(b)}>
                    Pay now
                  </button>
                  <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onMarkPaid(b)}>
                    Already paid
                  </button>
                  {canCancelPayment(b) && (
                    <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => onCancelPayment(b)}>
                      Class didn't happen
                    </button>
                  )}
                </div>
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

      {cancelled.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "26px 0 12px" }}>Cancelled</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            {cancelled.map((b) => (
              <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16, opacity: 0.75 }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15, textDecoration: "line-through" }}>{title(b)}</p>
                  <p className="text-muted">{subLine(b)}</p>
                </div>
                <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 16, textDecoration: "line-through" }}>${b.price}</span>
                <span className="badge badge-neutral">{paymentStatusDisplayName.cancelled}</span>
              </div>
            ))}
          </div>
        </>
      )}

      {payTarget && (
        <PayNowSheet
          amount={payTarget.price}
          coachName={coachProfile?.full_name ?? "your coach"}
          onClose={() => setPayTarget(null)}
          onConfirmPaid={() => {
            const target = payTarget;
            setPayTarget(null);
            if (target) void onMarkPaid(target);
          }}
        />
      )}
    </>
  );
}
