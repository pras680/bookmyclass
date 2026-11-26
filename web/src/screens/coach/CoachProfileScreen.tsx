import { useEffect, useState } from "react";
import { LESSON_HOURLY_RATE, normalizePayNowMobileNumber } from "@bookmyclass/shared";
import { useAppStore } from "../../state/AppStore";
import { CourtsCard } from "../../components/CourtsCard";

/// Web counterpart to the coach half of the Profile tab in
/// claude-design/project/BookMyClass App.dc.html, including the invite
/// code box — real now (see the multi-coach migrations): a student's
/// signup is rejected unless it names this exact code, which is how
/// they're linked to this coach specifically.
export function CoachProfileScreen() {
  const { profile, updateProfile } = useAppStore();
  const [phone, setPhone] = useState("");
  const [specialty, setSpecialty] = useState("");
  const [hourlyRate, setHourlyRate] = useState("");
  const [bio, setBio] = useState("");
  const [certsText, setCertsText] = useState("");
  const [locationsText, setLocationsText] = useState("");
  const [paynowNumber, setPaynowNumber] = useState("");
  const [paynowError, setPaynowError] = useState<string | null>(null);
  const [rateError, setRateError] = useState<string | null>(null);
  const [meetingLink, setMeetingLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copyLabel, setCopyLabel] = useState("Copy");

  useEffect(() => {
    if (!profile) return;
    setPhone(profile.phone ?? "");
    setSpecialty(profile.specialty ?? "");
    setHourlyRate(profile.hourly_rate != null ? String(profile.hourly_rate) : "");
    setBio(profile.bio ?? "");
    setCertsText(profile.certifications.join(", "));
    setLocationsText(profile.preferred_locations.join(", "));
    setPaynowNumber(profile.paynow_mobile_number ?? "");
    setMeetingLink(profile.default_meeting_link ?? "");
  }, [profile]);

  if (!profile) return null;

  const initials = profile.full_name
    .split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  function splitList(text: string) {
    return text
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
  }

  async function onSave() {
    setPaynowError(null);
    setRateError(null);
    setLinkError(null);
    const link = meetingLink.trim();
    if (link && !/^https:\/\/\S+$/.test(link)) {
      setLinkError("Use a full https:// link, e.g. https://meet.google.com/abc-defg-hij");
      return;
    }
    // Prices every new lesson request server-side, so reject rather than
    // guess — blank means "use the default rate".
    const rate = hourlyRate.trim() ? Number(hourlyRate.replace(/[$\s]/g, "")) : null;
    if (rate !== null && !(Number.isFinite(rate) && rate > 0)) {
      setRateError("Enter a number of dollars, e.g. 80.");
      return;
    }
    let normalizedPaynow: string | null = null;
    if (paynowNumber.trim()) {
      normalizedPaynow = normalizePayNowMobileNumber(paynowNumber);
      if (!normalizedPaynow) {
        setPaynowError("Doesn't look like a valid SG mobile number (e.g. +65 9123 4567).");
        return;
      }
    }

    setIsSaving(true);
    const ok = await updateProfile({
      phone: phone || null,
      specialty: specialty || null,
      hourly_rate: rate,
      bio: bio || null,
      certifications: splitList(certsText),
      preferred_locations: splitList(locationsText),
      paynow_mobile_number: normalizedPaynow,
      default_meeting_link: link || null,
    });
    setIsSaving(false);
    if (ok) {
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    }
  }

  function copyInviteCode() {
    if (profile?.invite_code) void navigator.clipboard.writeText(profile.invite_code);
    setCopyLabel("Copied!");
    setTimeout(() => setCopyLabel("Copy"), 1500);
  }

  return (
    <>
      <h1 style={{ fontSize: 28 }}>Profile</h1>
      <p className="text-muted" style={{ margin: "6px 0 28px", fontSize: 14.5 }}>
        Your public coaching profile and invite code.
      </p>

      <div className="card" style={{ maxWidth: 640 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 20 }}>
          <div className="avatar" style={{ background: "var(--color-primary-soft)", color: "var(--color-primary)" }}>
            {initials}
          </div>
          <div>
            <p style={{ fontWeight: 700, fontSize: 17 }}>{profile.full_name}</p>
            <p className="text-muted">{specialty || "Coach"}</p>
          </div>
        </div>

        <div className="profile-grid">
          <div className="field">
            <label htmlFor="coachprofile-email">Email</label>
            <input id="coachprofile-email" className="input" value={profile.email ?? ""} disabled />
          </div>
          <div className="field">
            <label htmlFor="coachprofile-phone">Phone</label>
            <input id="coachprofile-phone" className="input" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="coachprofile-specialty">Specialty</label>
            <input id="coachprofile-specialty" className="input" placeholder="e.g. Tennis, junior development" value={specialty} onChange={(e) => setSpecialty(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="coachprofile-lesson-rate-hour">Lesson rate ($ / hour)</label>
            <input id="coachprofile-lesson-rate-hour"
              className="input"
              inputMode="decimal"
              placeholder={`Default ${LESSON_HOURLY_RATE}`}
              value={hourlyRate}
              onChange={(e) => setHourlyRate(e.target.value)}
            />
            {rateError ? (
              <p style={{ fontSize: 12.5, marginTop: 6, color: "var(--color-danger)" }}>{rateError}</p>
            ) : (
              <p className="text-faint" style={{ fontSize: 12.5, marginTop: 6 }}>Applies to new lesson requests; existing bookings keep their price.</p>
            )}
          </div>
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="coachprofile-bio">Bio</label>
          <textarea id="coachprofile-bio" className="input" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} />
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="coachprofile-certifications">Certifications</label>
          <input id="coachprofile-certifications" className="input" placeholder="Comma-separated, e.g. USPTA Certified, First Aid / CPR" value={certsText} onChange={(e) => setCertsText(e.target.value)} />
          {profile.certifications.length > 0 && (
            <div className="row-wrap" style={{ marginTop: 8 }}>
              {profile.certifications.map((c) => (
                <span key={c} className="badge badge-info">
                  {c}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="coachprofile-preferred-court-locations">Preferred court locations</label>
          <input id="coachprofile-preferred-court-locations" className="input" placeholder="Comma-separated, e.g. Riverside Tennis Club" value={locationsText} onChange={(e) => setLocationsText(e.target.value)} />
          {profile.preferred_locations.length > 0 && (
            <div className="row-wrap" style={{ marginTop: 8 }}>
              {profile.preferred_locations.map((l) => (
                <span key={l} className="badge badge-success">
                  {l}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="coachprofile-paynow-mobile-number">PayNow mobile number</label>
          <input id="coachprofile-paynow-mobile-number"
            className="input"
            placeholder="+65 9123 4567"
            value={paynowNumber}
            onChange={(e) => {
              setPaynowNumber(e.target.value);
              setPaynowError(null);
            }}
          />
          {paynowError ? (
            <p style={{ fontSize: 12.5, marginTop: 6, color: "var(--color-danger)" }}>{paynowError}</p>
          ) : (
            <p className="text-faint" style={{ fontSize: 12.5, marginTop: 6 }}>
              Shown as a scannable QR to your students at checkout — get this wrong and payments go to the wrong account.
            </p>
          )}
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label htmlFor="coachprofile-video-call-link">Video-call link</label>
          <input
            id="coachprofile-video-call-link"
            className="input"
            placeholder="https://meet.google.com/…"
            value={meetingLink}
            onChange={(e) => {
              setMeetingLink(e.target.value);
              setLinkError(null);
            }}
          />
          {linkError ? (
            <p style={{ fontSize: 12.5, marginTop: 6, color: "var(--color-danger)" }}>{linkError}</p>
          ) : (
            <p className="text-faint" style={{ fontSize: 12.5, marginTop: 6 }}>
              Added to new private lessons, so students get a "Join video call" link. Leave blank for in-person only.
            </p>
          )}
        </div>

        <div className="field" style={{ marginTop: 14 }}>
          <label>Your invite code</label>
          <div className="invite-box">
            <span className="invite-code">{profile.invite_code ?? "—"}</span>
            <button type="button" className="btn btn-dark" style={{ padding: "7px 12px", fontSize: 12.5 }} onClick={copyInviteCode}>
              {copyLabel}
            </button>
          </div>
        </div>

        <button type="button" className="btn btn-primary" style={{ marginTop: 22, padding: "12px 24px", alignSelf: "flex-start" }} disabled={isSaving} onClick={onSave}>
          {isSaving ? "Saving…" : saved ? "Saved!" : "Save changes"}
        </button>
      </div>

      <CourtsCard />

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
