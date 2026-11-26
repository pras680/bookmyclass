import { useState, type FormEvent } from "react";
import { useAppStore } from "../state/AppStore";

/// Student Profile: people the student books for ("book for my child").
/// They have no login — bookings stay the parent's, `dependent_id` records
/// who the session is for, and the coach sees that name on the request.
export function FamilyMembersCard() {
  const store = useAppStore();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function onAdd(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    const ok = await store.addDependent(name.trim());
    setBusy(false);
    if (ok) setName("");
  }

  return (
    <section className="card" style={{ marginTop: 20 }} aria-labelledby="family-heading">
      <h3 id="family-heading" className="card-title">
        Family members
      </h3>
      <p className="text-muted">Book lessons and clinics for someone without their own account, like your child.</p>
      {store.dependents.length === 0 && <p className="text-faint">Nobody added yet.</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {store.dependents.map((d) => (
          <li key={d.id} className="row-between" style={{ alignItems: "center" }}>
            <span style={{ fontWeight: 600 }}>{d.full_name}</span>
            <button
              type="button"
              className="btn btn-danger-outline"
              aria-label={`Remove ${d.full_name}`}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await store.removeDependent(d);
                setBusy(false);
              }}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
      <form onSubmit={onAdd} className="row-wrap" style={{ alignItems: "flex-end", marginTop: 8 }}>
        <div className="field" style={{ flex: 1, minWidth: 180 }}>
          <label htmlFor="family-name">Name</label>
          <input id="family-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ava Tan" />
        </div>
        <button type="submit" className="btn btn-primary" style={{ padding: "11px 18px" }} disabled={busy || !name.trim()}>
          Add family member
        </button>
      </form>
    </section>
  );
}
