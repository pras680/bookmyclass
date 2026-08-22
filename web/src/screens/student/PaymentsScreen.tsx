import { useMemo, useState } from "react";
import {
  canCancelPackagePurchase,
  canCancelPayment,
  canMarkPackagePaymentAwaiting,
  canMarkPaymentAwaiting,
  displayDate,
  displayTime,
  isSessionOver,
  paymentStatusDisplayName,
  type Booking,
  type PackagePlan,
  type StudentPackage,
} from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { PayNowSheet } from "../../components/PayNowSheet";
import { NotLinkedToCoachCard } from "../../components/NotLinkedToCoachCard";

/// Web counterpart to the student half of the Payments tab in
/// claude-design/project/BookMyClass App.dc.html, plus the package-hours
/// feature (buy/pay for a package, see remaining balance, track refund
/// requests) — not in the original mock at all. Only shows sessions whose
/// payment is actually due (see isSessionOver) — upcoming/not-yet-happened
/// bookings live on the Schedule tab instead.
export function StudentPaymentsScreen() {
  const store = useAppStore();
  const { bookings, markPaymentAwaiting, cancelPayment, coachProfile } = store;
  const [busyId, setBusyId] = useState<string | null>(null);
  const [payTarget, setPayTarget] = useState<Booking | null>(null);
  const [packagePayTarget, setPackagePayTarget] = useState<StudentPackage | null>(null);

  const dueSessions = useMemo(
    () => bookings.filter((b) => (b.status === "confirmed" || b.status === "completed") && isSessionOver(b)),
    [bookings]
  );
  const pending = dueSessions.filter((b) => b.payment_status === "unpaid" || b.payment_status === "awaiting_confirmation");
  const completed = dueSessions.filter((b) => b.payment_status === "paid");
  const cancelled = dueSessions.filter((b) => b.payment_status === "cancelled");
  const refundRequests = useMemo(() => bookings.filter((b) => b.package_refund_status != null), [bookings]);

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

  if (!store.isLinkedToCoach) {
    return (
      <>
        <h1 style={{ fontSize: 28 }}>Payments</h1>
        <NotLinkedToCoachCard />
      </>
    );
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Payments</h1>
      <p className="text-muted" style={{ margin: "6px 0 24px", fontSize: 14.5 }}>
        Track what you owe and what you've paid.
      </p>

      <PackagesSection store={store} onPay={setPackagePayTarget} />

      {refundRequests.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Package refund requests</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
            {refundRequests.map((b) => (
              <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>{title(b)}</p>
                  <p className="text-muted">{subLine(b)} · {b.package_hours_consumed} hr(s)</p>
                </div>
                <span
                  className={`badge ${
                    b.package_refund_status === "approved" ? "badge-success" : b.package_refund_status === "rejected" ? "badge-danger" : "badge-warning"
                  }`}
                >
                  {b.package_refund_status === "approved" ? "Refunded" : b.package_refund_status === "rejected" ? "Kept as spent" : "Awaiting coach decision"}
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      <h3 style={{ fontSize: 16, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 10 }}>
        Pending
        {pending.length > 0 && <span className="badge badge-coral">${pending.reduce((sum, b) => sum + b.price, 0)} due</span>}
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
                  {paymentStatusDisplayName[b.payment_status]}
                </span>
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
            <span className={`badge ${b.package_id ? "badge-info" : "badge-success"}`}>{b.package_id ? "Package" : paymentStatusDisplayName.paid}</span>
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
          mobileNumber={coachProfile?.paynow_mobile_number ?? null}
          onClose={() => setPayTarget(null)}
          onConfirmPaid={() => {
            const target = payTarget;
            setPayTarget(null);
            if (target) void onMarkPaid(target);
          }}
        />
      )}

      {packagePayTarget && (
        <PayNowSheet
          amount={packagePayTarget.price}
          coachName={coachProfile?.full_name ?? "your coach"}
          mobileNumber={coachProfile?.paynow_mobile_number ?? null}
          onClose={() => setPackagePayTarget(null)}
          onConfirmPaid={() => {
            const target = packagePayTarget;
            setPackagePayTarget(null);
            if (target) void store.markPackagePaymentAwaiting(target);
          }}
        />
      )}
    </>
  );
}

function PackagesSection({ store, onPay }: { store: ReturnType<typeof useAppStore>; onPay: (pkg: StudentPackage) => void }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const activePlans = store.packagePlans.filter((p) => p.active);

  async function onBuy(plan: PackagePlan) {
    setBusyId(plan.id);
    await store.purchasePackage(plan);
    setBusyId(null);
  }
  async function onMarkPaid(pkg: StudentPackage) {
    setBusyId(pkg.id);
    await store.markPackagePaymentAwaiting(pkg);
    setBusyId(null);
  }
  async function onCancelPurchase(pkg: StudentPackage) {
    setBusyId(pkg.id);
    await store.cancelPackagePurchase(pkg);
    setBusyId(null);
  }

  return (
    <>
      {store.studentPackages.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Your packages</h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
            {store.studentPackages.map((pkg) => {
              const busy = busyId === pkg.id;
              return (
                <div key={pkg.id} className="card">
                  <div className="row-wrap" style={{ alignItems: "center" }}>
                    <div style={{ flex: 1, minWidth: 160 }}>
                      <p style={{ fontWeight: 700, fontSize: 15 }}>{pkg.plan_name}</p>
                      <p className="text-muted">
                        {pkg.remaining_hours} of {pkg.total_hours} hours left
                      </p>
                    </div>
                    <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 17 }}>${pkg.price}</span>
                    <span className={`badge ${pkg.payment_status === "awaiting_confirmation" ? "badge-info" : pkg.payment_status === "paid" ? "badge-success" : "badge-warning"}`}>
                      {paymentStatusDisplayName[pkg.payment_status]}
                    </span>
                  </div>
                  {canMarkPackagePaymentAwaiting(pkg) && (
                    <div className="row-wrap" style={{ marginTop: 14 }}>
                      <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onPay(pkg)}>
                        Pay now
                      </button>
                      <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onMarkPaid(pkg)}>
                        Already paid
                      </button>
                      {canCancelPackagePurchase(pkg) && (
                        <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => onCancelPurchase(pkg)}>
                          Cancel purchase
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {activePlans.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Buy a package</h3>
          <div className="row-wrap" style={{ marginBottom: 26 }}>
            {activePlans.map((plan) => {
              const busy = busyId === plan.id;
              return (
                <div key={plan.id} className="card" style={{ minWidth: 180 }}>
                  <p className="card-title">{plan.name}</p>
                  <p className="text-muted">{plan.num_hours} hours</p>
                  <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 20 }}>${plan.price}</p>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => onBuy(plan)}>
                    {busy ? "…" : "Purchase"}
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </>
  );
}
