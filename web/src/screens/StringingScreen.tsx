import { useMemo, useState, type FormEvent } from "react";
import {
  canCancelStringingPayment,
  canMarkStringingPaymentAwaiting,
  dateOnlyFromDate,
  displayDate,
  nextStringingStatus,
  paymentStatusDisplayName,
  stringingStatusDisplayName,
  type StringingJob,
} from "@bookmyclass/shared";
import { useAppStore } from "../state/AppStore";
import { NotLinkedToCoachCard } from "../components/NotLinkedToCoachCard";

type Filter = "all" | "pending" | "completed" | "unpaid" | "paid";
const filterDefs: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "pending", label: "Pending" },
  { key: "completed", label: "Completed" },
  { key: "unpaid", label: "Unpaid" },
  { key: "paid", label: "Paid" },
];

/// Web counterpart to the Stringing tab in
/// claude-design/project/BookMyClass App.dc.html — wasn't on the web app
/// at all before this redesign. The mock's job status is a simplified
/// pending/completed pair; the real schema tracks
/// queued -> in_progress -> ready -> picked_up (see StringingStatus in
/// packages/shared), which is kept here (a coach "Advance" button steps
/// through it) rather than collapsed to match the mock, since that
/// granularity is real existing functionality. Payment badges/actions
/// reuse the same payment_status state machine as bookings (see
/// supabase/migrations/20260821155720_stringing_payment_status.sql) rather
/// than the mock's extra "payment requested" coach-initiated state, to
/// stay consistent with how Payments already works elsewhere in the app.
export function StringingScreen() {
  const store = useAppStore();
  const [filter, setFilter] = useState<Filter>("all");
  const [busyId, setBusyId] = useState<string | null>(null);

  const statusBadgeClass = (status: StringingJob["status"]) => (status === "picked_up" ? "badge-success" : "badge-warning");
  const paymentBadgeClass = (status: StringingJob["payment_status"]) =>
    status === "paid" ? "badge-success" : status === "awaiting_confirmation" ? "badge-info" : status === "cancelled" ? "badge-neutral" : "badge-danger";

  const rows = useMemo(() => {
    let base = store.stringingJobs;
    if (filter === "pending") base = base.filter((j) => j.status !== "picked_up");
    if (filter === "completed") base = base.filter((j) => j.status === "picked_up");
    if (filter === "unpaid") base = base.filter((j) => j.payment_status === "unpaid" || j.payment_status === "awaiting_confirmation");
    if (filter === "paid") base = base.filter((j) => j.payment_status === "paid");
    return base;
  }, [store.stringingJobs, filter]);

  async function onAdvance(job: StringingJob) {
    setBusyId(job.id);
    await store.advanceStringingStatus(job);
    setBusyId(null);
  }
  async function onMarkPaid(job: StringingJob) {
    setBusyId(job.id);
    await store.markStringingPaid(job);
    setBusyId(null);
  }
  async function onMarkAwaiting(job: StringingJob) {
    setBusyId(job.id);
    await store.markStringingPaymentAwaiting(job);
    setBusyId(null);
  }
  async function onCancelPayment(job: StringingJob) {
    setBusyId(job.id);
    await store.cancelStringingPayment(job);
    setBusyId(null);
  }

  if (!store.isCoach && !store.isLinkedToCoach) {
    return (
      <>
        <h1 style={{ fontSize: 28 }}>Stringing</h1>
        <NotLinkedToCoachCard />
      </>
    );
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Stringing</h1>
      <p className="text-muted" style={{ margin: "6px 0 28px", fontSize: 14.5 }}>
        {store.isCoach ? "Track stringing jobs and payments across your athletes." : "Submit a stringing request and track your past ones."}
      </p>

      {!store.isCoach && <NewRequestForm />}

      {store.isCoach && (
        <div className="row-wrap" style={{ marginBottom: 18 }}>
          {filterDefs.map((f) => (
            <button key={f.key} type="button" className={`btn ${filter === f.key ? "btn-primary" : "btn-outline"}`} onClick={() => setFilter(f.key)}>
              {f.label}
            </button>
          ))}
        </div>
      )}

      {!store.isCoach && <h3 style={{ fontSize: 16, margin: "0 0 14px" }}>Your requests</h3>}

      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {rows.length === 0 && <p className="text-faint">Nothing to show.</p>}
        {rows.map((job) => {
          const busy = busyId === job.id;
          const next = nextStringingStatus(job.status);
          return (
            <div key={job.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
              <div style={{ flex: 1, minWidth: 180 }}>
                <p style={{ fontWeight: 700, fontSize: 15 }}>{job.racket}</p>
                <p className="text-muted">
                  {store.isCoach ? `${job.student?.full_name ?? "—"} · ` : "Submitted "}
                  {displayDate(job.drop_off_date)}
                </p>
              </div>
              <span className={`badge ${statusBadgeClass(job.status)}`}>{stringingStatusDisplayName[job.status]}</span>
              <span className={`badge ${paymentBadgeClass(job.payment_status)}`}>{paymentStatusDisplayName[job.payment_status]}</span>
              <div className="row-wrap">
                {store.isCoach && next && (
                  <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onAdvance(job)}>
                    Mark {stringingStatusDisplayName[next].toLowerCase()}
                  </button>
                )}
                {store.isCoach && (job.payment_status === "unpaid" || job.payment_status === "awaiting_confirmation") && (
                  <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onMarkPaid(job)}>
                    {job.payment_status === "awaiting_confirmation" ? "Confirm payment received" : "Mark as paid"}
                  </button>
                )}
                {!store.isCoach && canMarkStringingPaymentAwaiting(job) && (
                  <button type="button" className="btn btn-dark" disabled={busy} onClick={() => onMarkAwaiting(job)}>
                    Mark as paid
                  </button>
                )}
                {!store.isCoach && canCancelStringingPayment(job) && (
                  <button type="button" className="btn btn-danger-outline" disabled={busy} onClick={() => onCancelPayment(job)}>
                    Cancel payment
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}

function NewRequestForm() {
  const { submitStringingRequest } = useAppStore();
  const [racket, setRacket] = useState("");
  const [stringType, setStringType] = useState("");
  const [tension, setTension] = useState(52);
  const [notes, setNotes] = useState("");
  const [date, setDate] = useState(dateOnlyFromDate(new Date()));
  const [isSubmitting, setIsSubmitting] = useState(false);

  const invalid = !racket.trim() || !stringType.trim();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (invalid) return;
    setIsSubmitting(true);
    const ok = await submitStringingRequest(racket.trim(), stringType.trim(), tension, notes.trim(), date || null);
    setIsSubmitting(false);
    if (ok) {
      setRacket("");
      setStringType("");
      setNotes("");
    }
  }

  return (
    <form onSubmit={onSubmit} className="card" style={{ marginBottom: 28 }}>
      <h3 style={{ fontSize: 16, marginBottom: 4 }}>New stringing request</h3>
      <div className="profile-grid">
        <div className="field">
          <label htmlFor="stringing-racquet-model">Racquet model</label>
          <input id="stringing-racquet-model" className="input" placeholder="e.g. Yonex Ezone 98" value={racket} onChange={(e) => setRacket(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="stringing-string-type">String type</label>
          <input id="stringing-string-type" className="input" placeholder="e.g. Luxilon ALU Power" value={stringType} onChange={(e) => setStringType(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="stringing-tension-lbs">Tension (lbs)</label>
          <input id="stringing-tension-lbs" className="input" type="number" min={20} max={80} value={tension} onChange={(e) => setTension(Number(e.target.value))} />
        </div>
        <div className="field">
          <label htmlFor="stringing-drop-off-date">Drop-off date</label>
          <input id="stringing-drop-off-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="stringing-notes">Notes</label>
        <textarea id="stringing-notes" className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <button type="submit" className="btn btn-primary" style={{ marginTop: 16, padding: "11px 22px", alignSelf: "flex-start" }} disabled={invalid || isSubmitting}>
        {isSubmitting ? "Submitting…" : "Submit request"}
      </button>
    </form>
  );
}
