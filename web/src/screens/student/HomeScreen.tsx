import { useMemo } from "react";
import { dateOnlyFromDate, displayDate, displayTime, paymentStatusDisplayName, pastBookings, remainingPackageHours, upcomingBookings } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { NotLinkedToCoachCard } from "../../components/NotLinkedToCoachCard";

/// The student's post-login landing tab: remaining package hours, a
/// 7-day "your week" strip, next-up sessions, and recent (past 3)
/// sessions. The "calendar to book" is deliberately a lightweight
/// preview — tapping a day or the primary CTA switches to the Schedule
/// tab, which already has the full multi-select booking flow; duplicating
/// that here would just be a second, harder-to-keep-in-sync copy of it.
export function StudentHomeScreen({ onNavigate }: { onNavigate: (tab: "Schedule") => void }) {
  const store = useAppStore();

  const days = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(now);
      d.setDate(now.getDate() + i);
      d.setHours(0, 0, 0, 0);
      return d;
    });
  }, []);

  const sessionsPerDay = useMemo(() => {
    const counts = new Map<string, number>();
    for (const b of store.bookings) {
      if ((b.status === "pending" || b.status === "confirmed" || b.status === "completed") && b.slot) {
        counts.set(b.slot.date, (counts.get(b.slot.date) ?? 0) + 1);
      }
    }
    return counts;
  }, [store.bookings]);

  const remainingHours = remainingPackageHours(store.studentPackages);
  const upcoming = useMemo(() => upcomingBookings(store.bookings, 3), [store.bookings]);
  const recent = useMemo(() => pastBookings(store.bookings, 3), [store.bookings]);

  if (!store.isLinkedToCoach) {
    return (
      <>
        <h1 style={{ fontSize: 28 }}>Home</h1>
        <NotLinkedToCoachCard />
      </>
    );
  }

  function goToDay(day: Date) {
    store.setSelectedDate(day);
    onNavigate("Schedule");
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Home</h1>
      <p className="text-muted" style={{ margin: "6px 0 24px", fontSize: 14.5 }}>
        {store.coachProfile ? `Coached by ${store.coachProfile.full_name}` : ""}
      </p>

      <div className="row-wrap" style={{ gap: 12 }}>
        <div className="card" style={{ flex: 1, minWidth: 160 }}>
          <p className="text-muted">Package hours left</p>
          <p className="card-title" style={{ fontSize: 28 }}>
            {remainingHours}
          </p>
          {remainingHours === 0 && (
            <button type="button" className="btn btn-outline" style={{ alignSelf: "flex-start", marginTop: 4 }} onClick={() => onNavigate("Schedule")}>
              Buy a package
            </button>
          )}
        </div>
        <div className="card" style={{ flex: 1, minWidth: 160 }}>
          <p className="text-muted">Upcoming sessions</p>
          <p className="card-title" style={{ fontSize: 28 }}>
            {upcomingBookings(store.bookings).length}
          </p>
        </div>
      </div>

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Your week</h3>
      <div className="row-scroll">
        {days.map((d, i) => {
          const dateOnly = dateOnlyFromDate(d);
          const count = sessionsPerDay.get(dateOnly) ?? 0;
          return (
            <button key={i} type="button" className="daychip" onClick={() => goToDay(d)}>
              <span className="wd">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
              <span className="dn">{d.getDate()}</span>
              {count > 0 && <span style={{ width: 6, height: 6, borderRadius: "50%", background: "var(--color-primary)", marginTop: 2 }} />}
            </button>
          );
        })}
      </div>
      <button type="button" className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => onNavigate("Schedule")}>
        Book a session
      </button>

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Next up</h3>
      {upcoming.length === 0 && <p className="text-faint">No upcoming sessions yet.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {upcoming.map((b) => (
          <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: 1, minWidth: 160 }}>
              <p style={{ fontWeight: 700, fontSize: 15 }}>{b.slot?.type === "clinic" ? "Group clinic" : "Private lesson"}</p>
              <p className="text-muted">
                {b.slot ? displayDate(b.slot.date) : ""} · {b.slot ? displayTime(b.slot.start_time) : ""}
              </p>
            </div>
            <span className={`badge ${b.status === "pending" ? "badge-warning" : "badge-info"}`}>{b.status === "pending" ? "Pending" : "Confirmed"}</span>
          </div>
        ))}
      </div>

      <h3 style={{ fontSize: 16, margin: "28px 0 12px" }}>Recent sessions</h3>
      {recent.length === 0 && <p className="text-faint">No sessions yet.</p>}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {recent.map((b) => (
          <div key={b.id} className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: 1, minWidth: 160 }}>
              <p style={{ fontWeight: 700, fontSize: 15 }}>{b.slot?.type === "clinic" ? "Group clinic" : "Private lesson"}</p>
              <p className="text-muted">{b.slot ? displayDate(b.slot.date) : ""}</p>
            </div>
            <span className={`badge ${b.package_id ? "badge-info" : "badge-success"}`}>{b.package_id ? "Package" : paymentStatusDisplayName[b.payment_status]}</span>
          </div>
        ))}
      </div>
    </>
  );
}
