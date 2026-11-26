import { useEffect, useState } from "react";
import { useAppStore } from "../../state/AppStore";
import { FamilyMembersCard } from "../../components/FamilyMembersCard";

/// Web counterpart to the student half of the Profile tab in
/// claude-design/project/BookMyClass App.dc.html.
export function StudentProfileScreen() {
  const { profile, updateProfile, coachProfile } = useAppStore();
  const [skillLevel, setSkillLevel] = useState("");
  const [racquet, setRacquet] = useState("");
  const [locationsText, setLocationsText] = useState("");
  const [emergencyContact, setEmergencyContact] = useState("");
  const [birthday, setBirthday] = useState("");
  const [phone, setPhone] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!profile) return;
    setSkillLevel(profile.skill_level ?? "");
    setRacquet(profile.racquet ?? "");
    setLocationsText(profile.preferred_locations.join(", "));
    setEmergencyContact(profile.emergency_contact ?? "");
    setBirthday(profile.birthday ?? "");
    setPhone(profile.phone ?? "");
  }, [profile]);

  if (!profile) return null;

  const initials = profile.full_name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  async function onSave() {
    setIsSaving(true);
    const ok = await updateProfile({
      phone: phone || null,
      skill_level: skillLevel || null,
      racquet: racquet || null,
      preferred_locations: locationsText
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      emergency_contact: emergencyContact || null,
      birthday: birthday || null,
    });
    setIsSaving(false);
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    }
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Profile</h1>
      <p className="text-muted" style={{ margin: "6px 0 28px", fontSize: 14.5 }}>
        Your details and coaching connection.
      </p>

      <div className="card" style={{ maxWidth: 640 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20 }}>
          <div className="avatar" style={{ background: "var(--color-coral-soft)", color: "var(--color-coral-text)" }}>
            {initials}
          </div>
          <div>
            <p style={{ fontWeight: 700, fontSize: 17 }}>{profile.full_name}</p>
            <p className="text-muted">
              {coachProfile ? `Coached by ${coachProfile.full_name}` : "No coach linked"}
              {coachProfile?.invite_code ? ` · joined via ${coachProfile.invite_code}` : ""}
            </p>
          </div>
        </div>

        <div className="profile-grid">
          <div className="field">
            <label htmlFor="profile-email">Email</label>
            <input id="profile-email" className="input" value={profile.email ?? ""} disabled />
          </div>
          <div className="field">
            <label htmlFor="profile-phone">Phone</label>
            <input id="profile-phone" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="profile-skill-level">Skill level</label>
            <input id="profile-skill-level" className="input" placeholder="e.g. Intermediate" value={skillLevel} onChange={(e) => setSkillLevel(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="profile-racquet">Racquet</label>
            <input id="profile-racquet" className="input" placeholder="e.g. Yonex Ezone 98" value={racquet} onChange={(e) => setRacquet(e.target.value)} />
          </div>
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="profile-preferred-court-locations">Preferred court locations</label>
          <input id="profile-preferred-court-locations" className="input" placeholder="Comma-separated, e.g. Riverside Tennis Club, Home courts" value={locationsText} onChange={(e) => setLocationsText(e.target.value)} />
        </div>

        <div className="profile-grid" style={{ marginTop: 14 }}>
          <div className="field">
            <label htmlFor="profile-emergency-contact">Emergency contact</label>
            <input id="profile-emergency-contact" className="input" placeholder="Name — phone number" value={emergencyContact} onChange={(e) => setEmergencyContact(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="profile-birthday">Birthday</label>
            <input id="profile-birthday" className="input" type="date" value={birthday} onChange={(e) => setBirthday(e.target.value)} />
          </div>
        </div>

        <button type="button" className="btn btn-primary" style={{ marginTop: 22, padding: "12px 24px", alignSelf: "flex-start" }} disabled={isSaving} onClick={onSave}>
          {isSaving ? "Saving…" : saved ? "Saved!" : "Save changes"}
        </button>
      </div>

      <FamilyMembersCard />

      <SignOutRow />
    </>
  );
}

function SignOutRow() {
  const { signOut } = useAppStore();
  return (
    <button type="button" className="btn btn-outline" style={{ marginTop: 20 }} onClick={() => void signOut()}>
      Sign out
    </button>
  );
}
