import { useAppStore } from "../../state/AppStore";

/// Web counterpart to
/// ios/BookMyClass/Sources/BookMyClass/Screens/Student/ProfileView.swift.
/// Payment-history summary isn't ported yet.
export function ProfileScreen() {
  const { profile, signOut } = useAppStore();
  if (!profile) return null;

  const initials = profile.full_name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <>
      <div className="card" style={{ alignItems: "center", textAlign: "center" }}>
        <div
          style={{
            width: 56,
            height: 56,
            borderRadius: "50%",
            background: "var(--color-neutral-900)",
            color: "var(--color-bg)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 800,
          }}
        >
          {initials}
        </div>
        <p className="card-title">{profile.full_name}</p>
        <span className="text-muted">Member since {new Date(profile.member_since).toLocaleDateString()}</span>
      </div>

      <div className="card">
        <p className="card-title">Contact</p>
        <span className="text-muted">{profile.email ?? "No email on file"}</span>
        <span className="text-muted">{profile.phone ?? "No phone on file"}</span>
      </div>

      <button className="btn btn-secondary" onClick={() => void signOut()}>
        Sign Out
      </button>
    </>
  );
}
