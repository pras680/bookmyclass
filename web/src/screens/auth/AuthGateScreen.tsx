import { useState, type FormEvent } from "react";
import { useAppStore } from "../../state/AppStore";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Auth/AuthGateView.swift.
/// Password reset isn't ported yet — sign in/up only.
export function AuthGateScreen() {
  const { authErrorMessage } = useAppStore();
  const [mode, setMode] = useState<"signIn" | "signUp">("signIn");

  return (
    <div className="app-shell">
      <div className="topbar" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
        <h1 style={{ fontSize: 28 }}>BookMyClass</h1>
        <span className="text-muted">{mode === "signIn" ? "Sign in to continue." : "Create a student account."}</span>
      </div>
      <div className="content">
        {mode === "signIn" ? <SignInForm /> : <SignUpForm />}
        {authErrorMessage && <div className="error-banner">{authErrorMessage}</div>}
        <div style={{ display: "flex", gap: 4, fontSize: 12 }}>
          <span className="text-muted">{mode === "signIn" ? "New here?" : "Already have an account?"}</span>
          <button className="btn btn-ghost" onClick={() => setMode(mode === "signIn" ? "signUp" : "signIn")}>
            {mode === "signIn" ? "Create an account" : "Sign in"}
          </button>
        </div>
        {mode === "signUp" && (
          <span className="text-muted">Coach account? Ask your coach — coach accounts aren't self-serve in this app.</span>
        )}
      </div>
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
    <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
      <div className="field">
        <label>Email</label>
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <div className="field">
        <label>Password</label>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
      </div>
      <button className="btn btn-primary" type="submit" disabled={isAuthBusy || !email || !password}>
        {isAuthBusy ? "Signing in…" : "Sign In"}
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

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void signUp(email, password, fullName, phone);
  }

  return (
    <form onSubmit={onSubmit} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
      <div className="field">
        <label>Full name</label>
        <input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </div>
      <div className="field">
        <label>Phone</label>
        <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
      </div>
      <div className="field">
        <label>Email</label>
        <input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
      </div>
      <div className="field">
        <label>Password (min. 6 characters)</label>
        <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />
      </div>
      <button className="btn btn-primary" type="submit" disabled={isAuthBusy || !fullName || !email || password.length < 6}>
        {isAuthBusy ? "Creating account…" : "Create Account"}
      </button>
      <span className="text-muted">If email confirmation is on for this project, check your inbox before signing in.</span>
    </form>
  );
}
