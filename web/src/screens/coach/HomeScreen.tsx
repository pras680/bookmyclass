import { useEffect, useMemo } from "react";
import { computeWeekUtilization, dateOnlyFromDate, displayTime, isWithinRange, sumPaidInRange, weekRange } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";

/// The coach's post-login landing tab — "this week" (Sunday–Saturday)
/// highlights: utilization, cancellations, earnings. Didn't exist before;
/// a prior "Overview" screen (deleted in an earlier redesign) computed a
/// rolling trailing-7-day window off paid_at instead of a real calendar
/// week — this is a fresh implementation, not a revival of that one.
export function CoachHomeScreen({ onNavigate }: { onNavigate: (tab: "Schedule") => void }) {
  const store = useAppStore();
  const { weekStart, setWeekStart, weekSlots, weekBlockedHours, isWeekLoading, loadWeek, bookings, stringingJobs, studentPackages } = store;

  useEffect(() => {
    void loadWeek(weekStart);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weekStart]);

  const { start, endExclusive } = useMemo(() => weekRange(weekStart), [weekStart]);
  const weekLabel = `${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${new Date(endExclusive.getTime() - 86400000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`;

  const utilization = useMemo(
    () =>
      computeWeekUtilization({
        weekStart,
        bookings,
        clinicSlots: weekSlots.filter((s) => s.type === "clinic" && !s.cancelled_at),
        blockedHours: weekBlockedHours,
      }),
    [weekStart, bookings, weekSlots, weekBlockedHours]
  );

  const cancelledThisWeek = useMemo(() => bookings.filter((b) => isWithinRange(b.cancelled_at, start, endExclusive)), [bookings, start, endExclusive]);
  const cancelledByStudents = cancelledThisWeek.filter((b) => b.cancelled_by === b.student_id).length;

  const sessionEarnings = useMemo(() => sumPaidInRange(bookings, start, endExclusive), [bookings, start, endExclusive]);
  const stringingEarnings = useMemo(() => sumPaidInRange(stringingJobs, start, endExclusive), [stringingJobs, start, endExclusive]);
  const packageEarnings = useMemo(() => sumPaidInRange(studentPackages, start, endExclusive), [studentPackages, start, endExclusive]);
  const totalEarnings = sessionEarnings + stringingEarnings + packageEarnings;

  const pending = useMemo(() => bookings.filter((b) => b.status === "pending"), [bookings]);
  const today = dateOnlyFromDate(new Date());
  const todaysSessions = useMemo(
    () =>
      bookings
        .filter((b) => (b.status === "confirmed" || b.status === "completed") && b.slot?.date === today)
        .sort((a, b) => (a.slot?.start_time ?? "").localeCompare(b.slot?.start_time ?? "")),
    [bookings, today]
  );

  function meterColor(pct: number) {
    if (pct < 40) return "var(--color-warning)";
    if (pct >= 75) return "var(--color-success)";
    return "var(--color-primary)";
  }

  return (
    <>
      <div className="row-between" style={{ alignItems: "center" }}>
        <div>
          <h1 style={{ fontSize: 28 }}>This week</h1>
          <p className="text-muted">{weekLabel}</p>
        </div>
        <div className="row-wrap">
          <button type="button" className="btn btn-outline" onClick={() => setWeekStart(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 7))}>
            ← Prev
          </button>
          <button type="button" className="btn btn-outline" onClick={() => setWeekStart(new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7))}>
            Next →
          </button>
        </div>
      </div>

      <div className="row-wrap" style={{ marginTop: 24, gap: 12 }}>
        <div className="card" style={{ flex: 1, minWidth: 160 }}>
          <p className="text-muted">Utilization</p>
          {utilization.utilizationPercent === null ? (
            <>
              <p className="card-title" style={{ fontSize: 28 }}>
                —
              </p>
              <p className="text-faint">You've blocked out the whole week.</p>
            </>
          ) : (
            <>
              <p className="card-title" style={{ fontSize: 28 }}>
                {utilization.utilizationPercent}%
              </p>
              <div style={{ height: 8, borderRadius: 999, background: "var(--color-primary-soft)", overflow: "hidden" }}>
                <div
                  style={{
                    height: "100%",
                    width: `${utilization.utilizationPercent}%`,
                    background: meterColor(utilization.utilizationPercent),
                    borderRadius: 999,
                  }}
                />
              </div>
              <p className="text-faint">
                {utilization.bookedHours} of {utilization.totalBookableHours - utilization.blockedHours} open hours booked
              </p>
            </>
          )}
        </div>

        <div className="card" style={{ flex: 1, minWidth: 160 }}>
          <p className="text-muted">Cancellations</p>
          <p className="card-title" style={{ fontSize: 28 }}>
            {cancelledThisWeek.length}
          </p>
          <p className="text-faint">{cancelledByStudents} by students</p>
        </div>

        <div className="card" style={{ flex: 1, minWidth: 160 }}>
          <p className="text-muted">Earnings</p>
          <p className="card-title" style={{ fontSize: 28 }}>
            ${totalEarnings}
          </p>
          <p className="text-faint">
            Sessions ${sessionEarnings} · Stringing ${stringingEarnings} · Packages ${packageEarnings}
          </p>
        </div>
      </div>

      {isWeekLoading && (
        <p className="text-faint" style={{ marginTop: 12 }}>
          Loading this week's numbers…
        </p>
      )}

      <div className="row-between" style={{ marginTop: 28, alignItems: "center" }}>
        <h3 style={{ fontSize: 16, margin: 0 }}>Pending requests</h3>
        {pending.length > 0 && <span className="badge badge-coral">{pending.length}</span>}
      </div>
      {pending.length === 0 ? (
        <p className="text-faint" style={{ marginTop: 8 }}>
          Nothing waiting on you.
        </p>
      ) : (
        <button type="button" className="btn btn-primary" style={{ marginTop: 10 }} onClick={() => onNavigate("Schedule")}>
          Review on Schedule
        </button>
      )}

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Today's sessions</h3>
      {todaysSessions.length === 0 && <p className="text-faint">Nothing confirmed for today yet.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {todaysSessions.map((b) => (
          <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: 1, minWidth: 160 }}>
              <p style={{ fontWeight: 700, fontSize: 15 }}>{b.student?.full_name ?? "A student"}</p>
              <p className="text-muted">{b.slot ? displayTime(b.slot.start_time) : ""}</p>
            </div>
            <span className="badge badge-info">Confirmed</span>
          </div>
        ))}
      </div>
    </>
  );
}
