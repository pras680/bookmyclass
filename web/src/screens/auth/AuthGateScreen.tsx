import { useState, type FormEvent } from "react";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to the login screen in
/// claude-design/project/BookMyClass App.dc.html. The Coach/Student toggle
/// only matters for sign-up — this app is still single-coach on the
/// backend (see the profile-fields migration's comment), so selecting
/// "Coach" + sign-up shows guidance instead of actually creating a second
/// coach account. The "Invite code" field on student sign-up is
/// display-only for the same reason — nothing validates it yet.
export function AuthGateScreen() {
  const { authErrorMessage } = useAppStore();
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");
  const [roleHint, setRoleHint] = useState<"coach" | "student">("student");

  const isSignIn = mode === "signIn";
  const isCoach = roleHint === "coach";
  const heading = isSignIn ? "Sign in" : isCoach ? "Create your coach account" : "Join with your invite code";
  const lede = isCoach
    ? isSignIn
      ? "Manage your calendar, athletes and invoices."
      : "Set up your schedule in under five minutes."
    : isSignIn
      ? "Book sessions on your coach's open slots."
      : "Enter the invite code your coach shared with you.";

  const todayLabel = new Date().toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

  return (
    <div style={{ minHeight: "100vh", display: "flex", flexDirection: "column" }}>
      <section className="auth-hero">
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <svg viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="4" width="18" height="17" rx="3"></rect>
            <path d="M3 9h18M8 2v4M16 2v4M8 14h.01M12 14h.01M16 14h.01"></path>
          </svg>
          <div>
            <h1>BookMyClass</h1>
            <p style={{ fontSize: 13.5, lineHeight: 1.4, margin: "6px 0 0", color: "rgba(255,255,255,.82)" }}>
              Scheduling, stringing and payments for coaches and athletes
            </p>
          </div>
        </div>
        <div className="row-wrap" style={{ marginTop: 22 }}>
          <span className="pill">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="4" width="18" height="17" rx="2"></rect>
              <path d="M3 9h18M8 2v4M16 2v4"></path>
            </svg>
            {todayLabel}
          </span>
          <span className="pill">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9"></circle>
              <path d="M12 7v5l3 2"></path>
            </svg>
            Sync'd with your coach's schedule
          </span>
        </div>
      </section>

      <section className="auth-card-wrap">
        <div className="auth-card">
          <h2 style={{ fontSize: 26, marginBottom: 6 }}>{heading}</h2>
          <p className="text-muted" style={{ fontSize: 14.5, marginBottom: 22 }}>
            {lede}
          </p>

          <div className="roletoggle">
            <button type="button" className={isCoach ? "active" : ""} onClick={() => setRoleHint("coach")}>
              Coach
            </button>
            <button type="button" className={!isCoach ? "active" : ""} onClick={() => setRoleHint("student")}>
              Student
            </button>
          </div>

          {isSignIn ? <SignInForm /> : isCoach ? <CoachSignupNotice /> : <SignUpForm />}

          {authErrorMessage && (
            <div className="error-banner" style={{ marginTop: 14 }}>
              {authErrorMessage}
            </div>
          )}

          <p className="text-muted" style={{ fontSize: 13.5, textAlign: "center", marginTop: 18 }}>
            {isSignIn ? "New here?" : "Already have an account?"}{" "}
            <a
              onClick={() => setMode(isSignIn ? "signUp" : "signIn")}
              style={{ color: "var(--color-primary)", fontWeight: 600, cursor: "pointer", textDecoration: "none" }}
            >
              {isSignIn ? "Create an account" : "Sign in instead"}
            </a>
          </p>
        </div>
      </section>
    </div>
  );
}

function SignInForm() {
  const { isAuthBusy, signIn } = useAppStore();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void signIn(email, password);
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="field" style={{ marginTop: 18 }}>
        <label>Email</label>
        <input className="input" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label>Password</label>
        <input
          className="input"
          type="password"
          placeholder="••••••••"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
        />
      </div>
      <button className="btn btn-primary btn-block" style={{ marginTop: 22, padding: 13, fontSize: 15 }} type="submit" disabled={isAuthBusy || !email || !password}>
        {isAuthBusy ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}

function SignUpForm() {
  const { isAuthBusy, signUp } = useAppStore();
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [inviteCode, setInviteCode] = useState("");

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void signUp(email, password, fullName, phone);
  }

  return (
    <form onSubmit={onSubmit}>
      <div className="field" style={{ marginTop: 18 }}>
        <label>Full name</label>
        <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label>Phone</label>
        <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label>Email</label>
        <input className="input" type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label>Password</label>
        <input
          className="input"
          type="password"
          placeholder="•••••••• (min. 6 characters)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="new-password"
        />
      </div>
      <div className="field" style={{ marginTop: 14 }}>
        <label>Invite code</label>
        <input className="input" placeholder="e.g. COACH-7F3K" value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} />
        <p className="text-faint" style={{ fontSize: 12.5, marginTop: 6 }}>
          Get this from your coach — shown on their Profile tab.
        </p>
      </div>
      <button
        className="btn btn-primary btn-block"
        style={{ marginTop: 22, padding: 13, fontSize: 15 }}
        type="submit"
        disabled={isAuthBusy || !fullName || !email || password.length < 6}
      >
        {isAuthBusy ? "Creating account…" : "Create account"}
      </button>
      <p className="text-faint" style={{ fontSize: 11, marginTop: 10 }}>
        If email confirmation is on for this project, check your inbox before signing in.
      </p>
    </form>
  );
}

function CoachSignupNotice() {
  return (
    <div style={{ marginTop: 18 }} className="text-muted">
      <p style={{ fontSize: 13.5 }}>
        Coach accounts aren't self-serve in this app yet — it's built around a single coach. Ask whoever runs your coaching
        business to set up your account.
      </p>
    </div>
  );
}
