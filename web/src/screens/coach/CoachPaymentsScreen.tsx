import { useMemo, useState, type FormEvent } from "react";
import { displayDate, displayTime, isSessionOver, paymentStatusDisplayName, type Booking, type PackagePlan, type StudentPackage } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { PayNowQR } from "../../components/PayNowQR";

/// Web counterpart to the coach half of the Payments tab in
/// claude-design/project/BookMyClass App.dc.html, plus package-hours
/// management (not in the original mock) — creating plans, confirming
/// package purchases, and deciding on refund requests. Stringing-job
/// payments live on the Stringing tab instead of being merged in here (the
/// mock combines both into one list) — keeps each tab's payment actions
/// next to the thing they're about. Once a session is over and still
/// unpaid, it's labelled "Pending payment" — see isSessionOver in
/// packages/shared.
export function CoachPaymentsScreen() {
  const store = useAppStore();
  const { bookings, markBookingPaid, profile } = store;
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
  const refundRequests = useMemo(
    () => bookings.filter((b) => b.package_refund_status === "pending" && inScope(b)),
    [bookings, studentFilter]
  );

  async function onConfirm(booking: Booking) {
    setBusyId(booking.id);
    await markBookingPaid(booking);
    setBusyId(null);
  }
  async function onApproveRefund(booking: Booking) {
    setBusyId(booking.id);
    await store.approvePackageRefund(booking);
    setBusyId(null);
  }
  async function onRejectRefund(booking: Booking) {
    setBusyId(booking.id);
    await store.rejectPackageRefund(booking);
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

      {refundRequests.length > 0 && (
        <>
          <h3 style={{ fontSize: 16, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 10 }}>
            Package refund requests <span className="badge badge-coral">{refundRequests.length}</span>
          </h3>
          <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
            {refundRequests.map((b) => {
              const busy = busyId === b.id;
              return (
                <div key={b.id} className="card">
                  <div className="row-wrap" style={{ alignItems: "center" }}>
                    <div style={{ flex: 1, minWidth: 160 }}>
                      <p style={{ fontWeight: 700, fontSize: 15 }}>{title(b)}</p>
                      <p className="text-muted">
                        {subLine(b)} · cancelled, {b.package_hours_consumed} hr(s) at stake
                      </p>
                    </div>
                  </div>
                  <div className="row-wrap" style={{ marginTop: 14 }}>
                    <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onApproveRefund(b)}>
                      Approve — refund the hour
                    </button>
                    <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => onRejectRefund(b)}>
                      Reject — keep it spent
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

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
      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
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

      <PackagePaymentsSection store={store} studentFilter={studentFilter} />
      <PackagePlansSection store={store} />

      <div className="card" style={{ marginTop: 26, alignItems: "center", textAlign: "center" }}>
        <p className="card-title">Your PayNow QR</p>
        <PayNowQR size={140} mobileNumber={profile?.paynow_mobile_number ?? null} />
        <p className="text-faint">
          {profile?.paynow_mobile_number
            ? "Shown to students at checkout — amount isn't encoded, students enter it themselves."
            : "Add your PayNow number on the Profile tab to show a QR to students."}
        </p>
      </div>
    </>
  );
}

function PackagePaymentsSection({ store, studentFilter }: { store: ReturnType<typeof useAppStore>; studentFilter: string }) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const rows = store.studentPackages.filter(
    (p) => (studentFilter === "all" || p.student?.full_name === studentFilter) && p.payment_status !== "cancelled"
  );
  if (rows.length === 0) return null;

  async function onConfirm(pkg: StudentPackage) {
    setBusyId(pkg.id);
    await store.confirmPackagePaid(pkg);
    setBusyId(null);
  }

  return (
    <>
      <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Package payments</h3>
      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
        {rows.map((pkg) => {
          const busy = busyId === pkg.id;
          return (
            <div key={pkg.id} className="card">
              <div className="row-wrap" style={{ alignItems: "center" }}>
                <div style={{ flex: 1, minWidth: 160 }}>
                  <p style={{ fontWeight: 700, fontSize: 15 }}>{pkg.plan_name}</p>
                  <p className="text-muted">
                    {pkg.student?.full_name ?? "—"} · {pkg.remaining_hours} of {pkg.total_hours} hours left
                  </p>
                </div>
                <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 17 }}>${pkg.price}</span>
                <span
                  className={`badge ${pkg.payment_status === "paid" ? "badge-success" : pkg.payment_status === "awaiting_confirmation" ? "badge-info" : "badge-warning"}`}
                >
                  {paymentStatusDisplayName[pkg.payment_status]}
                </span>
              </div>
              {pkg.payment_status !== "paid" && (
                <button type="button" className="btn btn-dark" style={{ marginTop: 14, alignSelf: "flex-start" }} disabled={busy} onClick={() => onConfirm(pkg)}>
                  Confirm payment received
                </button>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}

function PackagePlansSection({ store }: { store: ReturnType<typeof useAppStore> }) {
  const [name, setName] = useState("");
  const [numHours, setNumHours] = useState(8);
  const [price, setPrice] = useState(600);
  const [isCreating, setIsCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  async function onCreate(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || numHours < 1) return;
    setIsCreating(true);
    const ok = await store.createPackagePlan(name.trim(), numHours, price);
    setIsCreating(false);
    if (ok) {
      setName("");
      setNumHours(8);
      setPrice(600);
    }
  }

  async function onDeactivate(plan: PackagePlan) {
    setBusyId(plan.id);
    await store.deactivatePackagePlan(plan);
    setBusyId(null);
  }

  return (
    <>
      <h3 style={{ fontSize: 16, margin: "0 0 12px" }}>Package plans</h3>
      <form onSubmit={onCreate} className="card" style={{ marginBottom: 16 }}>
        <div className="profile-grid">
          <div className="field">
            <label htmlFor="coachpayments-name">Name</label>
            <input id="coachpayments-name" className="input" placeholder="e.g. 8-Session Package" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="coachpayments-hours">Hours</label>
            <input id="coachpayments-hours" className="input" type="number" min={1} value={numHours} onChange={(e) => setNumHours(Number(e.target.value))} />
          </div>
          <div className="field">
            <label htmlFor="coachpayments-price">Price ($)</label>
            <input id="coachpayments-price" className="input" type="number" min={0} value={price} onChange={(e) => setPrice(Number(e.target.value))} />
          </div>
        </div>
        <button type="submit" className="btn btn-primary" style={{ marginTop: 14, alignSelf: "flex-start" }} disabled={isCreating || !name.trim()}>
          {isCreating ? "Creating…" : "Add package plan"}
        </button>
      </form>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, marginBottom: 26 }}>
        {store.packagePlans.length === 0 && <p className="text-faint">No package plans yet.</p>}
        {store.packagePlans.map((plan) => {
          const busy = busyId === plan.id;
          return (
            <div key={plan.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16, opacity: plan.active ? 1 : 0.6 }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <p style={{ fontWeight: 700, fontSize: 15 }}>{plan.name}</p>
                <p className="text-muted">{plan.num_hours} hours</p>
              </div>
              <span style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 16 }}>${plan.price}</span>
              {plan.active ? (
                <button type="button" className="btn btn-outline" disabled={busy} onClick={() => onDeactivate(plan)}>
                  Deactivate
                </button>
              ) : (
                <span className="badge badge-neutral">Inactive</span>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
