import { useEffect, useState } from "react";
import { useAppStore } from "../state/AppStore";
import { BookScreen } from "./student/BookScreen";
import { BookingsScreen } from "./student/BookingsScreen";
import { ProfileScreen } from "./student/ProfileScreen";
import { CoachOverviewScreen } from "./coach/CoachOverviewScreen";
import { CoachScheduleScreen } from "./coach/CoachScheduleScreen";

type StudentTab = "Book" | "Bookings" | "Profile";
type CoachTab = "Overview" | "Schedule";

const studentTabs: StudentTab[] = ["Book", "Bookings", "Profile"];
const coachTabs: CoachTab[] = ["Overview", "Schedule"];

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Navigation/RootView.swift. Only the
/// tabs with a ported screen are wired up so far (Stringing, Approvals,
/// Payments, Reports, Settings from the iOS app aren't ported yet).
export function RootShell() {
  const { isCoach, refreshAll, unreadNotificationCount, errorMessage, setErrorMessage, markAllNotificationsRead } = useAppStore();
  const [studentTab, setStudentTab] = useState<StudentTab>("Book");
  const [coachTab, setCoachTab] = useState<CoachTab>("Overview");

  useEffect(() => {
    void refreshAll();
    // Runs once on mount, same as RootView's .task { await store.refreshAll() }.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (studentTab === "Bookings") void markAllNotificationsRead();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentTab]);

  const activeTab = isCoach ? coachTab : studentTab;

  return (
    <div className="app-shell">
      <div className="status-bar">
        <span>BookMyClass</span>
        <span style={{ color: "var(--color-accent)" }}>●</span>
      </div>
      <div className="topbar">
        <h4>{activeTab}</h4>
        {unreadNotificationCount > 0 && <span className="tag tag-accent">{unreadNotificationCount}</span>}
      </div>
      <div className="content">
        {errorMessage && (
          <div className="error-banner" onClick={() => setErrorMessage(null)} style={{ cursor: "pointer" }}>
            {errorMessage} — tap to dismiss
          </div>
        )}
        {isCoach ? (
          <>
            {coachTab === "Overview" && <CoachOverviewScreen />}
            {coachTab === "Schedule" && <CoachScheduleScreen />}
          </>
        ) : (
          <>
            {studentTab === "Book" && <BookScreen />}
            {studentTab === "Bookings" && <BookingsScreen />}
            {studentTab === "Profile" && <ProfileScreen />}
          </>
        )}
      </div>
      <div className="tabbar">
        {isCoach
          ? coachTabs.map((tab) => (
              <button key={tab} className={`tabbtn ${tab === coachTab ? "active" : ""}`} onClick={() => setCoachTab(tab)}>
                {tab}
              </button>
            ))
          : studentTabs.map((tab) => (
              <button key={tab} className={`tabbtn ${tab === studentTab ? "active" : ""}`} onClick={() => setStudentTab(tab)}>
                {tab}
              </button>
            ))}
      </div>
    </div>
  );
}
