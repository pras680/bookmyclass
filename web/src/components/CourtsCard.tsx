import { useState, type FormEvent } from "react";
import type { Court } from "@bookmyclass/shared";
import { useAppStore } from "../state/AppStore";

/// Coach Profile: the venues clinics are held at. A court a clinic still
/// uses can't be deleted (the database refuses) — rename it instead.
export function CourtsCard() {
  const store = useAppStore();
  const [editing, setEditing] = useState<Court | null>(null);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);

  function startEdit(court: Court | null) {
    setEditing(court);
    setName(court?.name ?? "");
    setAddress(court?.address ?? "");
  }

  async function onSave(e: FormEvent) {
    e.preventDefault();
    if (!name.trim() || !address.trim()) return;
    setBusy(true);
    const ok = editing ? await store.updateCourt(editing, name.trim(), address.trim()) : !!(await store.createCourt(name.trim(), address.trim()));
    setBusy(false);
    if (ok) startEdit(null);
  }

  return (
    <section className="card" style={{ marginTop: 20 }} aria-labelledby="courts-heading">
      <h3 id="courts-heading" className="card-title">
        Courts
      </h3>
      <p className="text-muted">Where your group clinics happen. Private lessons use the student's own location.</p>
      {store.courts.length === 0 && <p className="text-faint">No courts yet — add one here or when you create a clinic.</p>}
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        {store.courts.map((c) => (
          <li key={c.id} className="row-between" style={{ alignItems: "center", flexWrap: "wrap" }}>
            <span>
              <strong>{c.name}</strong> <span className="text-muted">· {c.address}</span>
            </span>
            <span className="row-wrap">
              <button type="button" className="btn btn-outline" aria-label={`Edit ${c.name}`} disabled={busy} onClick={() => startEdit(c)}>
                Edit
              </button>
              <button
                type="button"
                className="btn btn-danger-outline"
                aria-label={`Remove ${c.name}`}
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  await store.deleteCourt(c);
                  setBusy(false);
                }}
              >
                Remove
              </button>
            </span>
          </li>
        ))}
      </ul>
      <form onSubmit={onSave} style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 8 }}>
        <div className="field">
          <label htmlFor="court-name">{editing ? `Rename ${editing.name}` : "Court name"}</label>
          <input id="court-name" className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Court 2" />
        </div>
        <div className="field">
          <label htmlFor="court-venue">Venue</label>
          <input id="court-venue" className="input" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Kallang Tennis Hub" />
        </div>
        <div className="row-wrap" style={{ gridColumn: "1 / -1" }}>
          <button type="submit" className="btn btn-primary" disabled={busy || !name.trim() || !address.trim()}>
            {editing ? "Save court" : "Add court"}
          </button>
          {editing && (
            <button type="button" className="btn btn-outline" onClick={() => startEdit(null)}>
              Cancel
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
