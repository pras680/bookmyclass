import { useEffect, useState } from "react";
import { useAppStore } from "../state/AppStore";
import { StudentHomeScreen } from "./student/HomeScreen";
import { StudentScheduleScreen } from "./student/ScheduleScreen";
import { StudentPaymentsScreen } from "./student/PaymentsScreen";
import { StudentProfileScreen } from "./student/ProfileScreen";
import { CoachHomeScreen } from "./coach/HomeScreen";
import { CoachScheduleScreen } from "./coach/ScheduleScreen";
import { CoachPaymentsScreen } from "./coach/CoachPaymentsScreen";
import { CoachProfileScreen } from "./coach/CoachProfileScreen";
import { StringingScreen } from "./StringingScreen";
import { supabase } from "../lib/supabaseClient";

type Tab = "Home" | "Schedule" | "Stringing" | "Payments" | "Profile";
const tabs: Tab[] = ["Home", "Schedule", "Stringing", "Payments", "Profile"];

const homeIcon = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 11l9-8 9 8"></path>
    <path d="M5 10v10h14V10"></path>
  </svg>
);
const scheduleIcon = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="4" width="18" height="17" rx="2"></rect>
    <path d="M3 9h18M8 2v4M16 2v4"></path>
  </svg>
);
const stringingIcon = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="7" cy="17" r="3"></circle>
    <circle cx="17" cy="7" r="3"></circle>
    <path d="M9.2 14.8 14.8 9.2"></path>
  </svg>
);
const paymentsIcon = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="9"></circle>
    <path d="M12 7v10M9.5 9.5c0-1.1 1.1-2 2.5-2s2.5.9 2.5 2-1.1 1.7-2.5 2-2.5.9-2.5 2 1.1 2 2.5 2 2.5-.9 2.5-2"></path>
  </svg>
);
const profileIcon = (
  <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="8" r="4"></circle>
    <path d="M4 20c0-3.9 3.6-7 8-7s8 3.1 8 7"></path>
  </svg>
);
const tabIcons: Record<Tab, JSX.Element> = {
  Home: homeIcon,
  Schedule: scheduleIcon,
  Stringing: stringingIcon,
  Payments: paymentsIcon,
  Profile: profileIcon,
};

/// Web counterpart to the app shell in
/// claude-design/project/BookMyClass App.dc.html — same tabs for both
/// roles (Home/Schedule/Stringing/Payments/Profile — Home added for the
/// post-login dashboard, not in the original mock), dark navy top bar +
/// bottom nav. The mock's topbar role-switch pill is dropped: it's a
/// design-tool convenience for previewing both roles in one prototype, not
/// something that makes sense in a real authenticated app (role comes from
/// the signed-in account, not a toggle). Reports/Settings from the iOS app
/// aren't ported yet.
export function RootShell() {
  const { isCoach, refreshAll, unreadNotificationCount, errorMessage, setErrorMessage, markAllNotificationsRead } = useAppStore();
  const [tab, setTab] = useState<Tab>("Home");

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (tab === "Schedule" || tab === "Payments") void markAllNotificationsRead();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  return (
    <div className="app-shell">
      <div className="topbar">
        <div className="topbar-brand">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FF6B4A" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="17" rx="3"></rect>
            <path d="M3 9h18M8 2v4M16 2v4"></path>
          </svg>
          BookMyClass
          {unreadNotificationCount > 0 && <span className="badge badge-coral">{unreadNotificationCount}</span>}
        </div>
        <button type="button" className="icon-btn" aria-label="Sign out" onClick={() => void supabase.auth.signOut()}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
            <path d="M16 17l5-5-5-5"></path>
            <path d="M21 12H9"></path>
          </svg>
        </button>
      </div>

      <main className="main">
        {errorMessage && (
          <div className="error-banner" onClick={() => setErrorMessage(null)} style={{ cursor: "pointer", marginBottom: 16 }}>
            {errorMessage} — tap to dismiss
          </div>
        )}
        {tab === "Home" && (isCoach ? <CoachHomeScreen onNavigate={setTab} /> : <StudentHomeScreen onNavigate={setTab} />)}
        {tab === "Schedule" && (isCoach ? <CoachScheduleScreen /> : <StudentScheduleScreen />)}
        {tab === "Stringing" && <StringingScreen />}
        {tab === "Payments" && (isCoach ? <CoachPaymentsScreen /> : <StudentPaymentsScreen />)}
        {tab === "Profile" && (isCoach ? <CoachProfileScreen /> : <StudentProfileScreen />)}
      </main>

      <nav className="bottomnav" aria-label="Main">
        {tabs.map((t) => (
          <button key={t} type="button" className={`navbtn ${t === tab ? "active" : ""}`} aria-current={t === tab ? "page" : undefined} onClick={() => setTab(t)}>
            {tabIcons[t]}
            {t}
          </button>
        ))}
      </nav>
    </div>
  );
}
