import { useEffect, useState } from "react";
import { displayDate, type DateOnly, type Slot } from "@bookmyclass/shared";
import { useAppStore } from "../state/AppStore";

const NEW_COURT = "__new__";

/// Coach's "Add clinic" form on the Schedule tab — the web counterpart to
/// the iOS Coach → Schedule "Add Slot" flow, which until now was the only
/// way to create a clinic. A clinic needs one of the coach's own courts;
/// if they have none yet, the court fields are shown inline instead of
/// sending them off to a separate courts screen first. Pass `slot` to edit
/// an existing clinic instead (update_clinic: booked students are told if
/// the time or court changes; extra capacity pulls from the waitlist).
export function CreateClinicDialog({ date, slot, onClose }: { date: DateOnly; slot?: Slot; onClose: () => void }) {
  const store = useAppStore();
  const [clinicDate, setClinicDate] = useState<DateOnly>(slot?.date ?? date);
  const [startTime, setStartTime] = useState(slot?.start_time.slice(0, 5) ?? "18:00");
  const [endTime, setEndTime] = useState(slot?.end_time.slice(0, 5) ?? "19:30");
  const [courtId, setCourtId] = useState(slot?.court_id ?? store.courts[0]?.id ?? NEW_COURT);
  const [courtName, setCourtName] = useState("");
  const [courtAddress, setCourtAddress] = useState("");
  const [capacity, setCapacity] = useState(String(slot?.capacity ?? 6));
  const [price, setPrice] = useState(String(slot?.price ?? 35));
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const isNewCourt = courtId === NEW_COURT;

  // Courts load with the rest of the app; if the dialog opened first, it
  // defaulted to "new court" — switch to a real one once they arrive,
  // unless the coach has already started typing a new court.
  const firstCourtId = store.courts[0]?.id;
  useEffect(() => {
    if (firstCourtId && courtId === NEW_COURT && !courtName && !courtAddress) setCourtId(firstCourtId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstCourtId]);

  async function onSave() {
    setError(null);
    const cap = Number(capacity);
    const amount = Number(price);
    if (!startTime || !endTime || endTime <= startTime) return setError("End time must be after the start time.");
    if (!Number.isInteger(cap) || cap < 2) return setError("A clinic needs room for at least 2 players.");
    if (slot && cap < slot.booked_count) return setError(`${slot.booked_count} players are already booked — capacity can't go below that.`);
    if (!Number.isFinite(amount) || amount < 0) return setError("Enter a price per player, e.g. 35.");
    if (isNewCourt && (!courtName.trim() || !courtAddress.trim())) return setError("Give the new court a name and address.");

    setIsSaving(true);
    let resolvedCourtId = courtId;
    if (isNewCourt) {
      const court = await store.createCourt(courtName.trim(), courtAddress.trim());
      if (!court) return setIsSaving(false);
      resolvedCourtId = court.id;
    }
    const input = { date: clinicDate, startTime, endTime, courtId: resolvedCourtId, capacity: cap, price: amount };
    const ok = slot ? await store.updateClinic(slot, input) : await store.createClinic(input);
    setIsSaving(false);
    if (ok) onClose();
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" style={{ textAlign: "left", maxWidth: 400 }} onClick={(e) => e.stopPropagation()}>
        <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 19 }}>{slot ? "Edit clinic" : "New group clinic"}</p>
        {slot ? (
          slot.booked_count > 0 && (
            <p className="text-muted" style={{ marginTop: 4 }}>
              {slot.booked_count} booked — they'll be notified if the time or court changes.
            </p>
          )
        ) : (
          <p className="text-muted" style={{ marginTop: 4 }}>{displayDate(date)}</p>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 18 }}>
          {slot && (
            <div className="field" style={{ gridColumn: "1 / -1" }}>
              <label htmlFor="clinic-date">Date</label>
              <input id="clinic-date" className="input" type="date" value={clinicDate} onChange={(e) => setClinicDate(e.target.value)} />
            </div>
          )}
          <div className="field">
            <label htmlFor="createclinicdialog-starts">Starts</label>
            <input id="createclinicdialog-starts" className="input" type="time" step={1800} value={startTime} onChange={(e) => setStartTime(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="createclinicdialog-ends">Ends</label>
            <input id="createclinicdialog-ends" className="input" type="time" step={1800} value={endTime} onChange={(e) => setEndTime(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="createclinicdialog-players">Players</label>
            <input id="createclinicdialog-players" className="input" inputMode="numeric" value={capacity} onChange={(e) => setCapacity(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="createclinicdialog-price-player">Price / player ($)</label>
            <input id="createclinicdialog-price-player" className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          </div>
        </div>

        <div className="field" style={{ marginTop: 12 }}>
          <label htmlFor="createclinicdialog-court">Court</label>
          <select id="createclinicdialog-court" className="input" value={courtId} onChange={(e) => setCourtId(e.target.value)}>
            {store.courts.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.address}
              </option>
            ))}
            <option value={NEW_COURT}>+ Add a new court</option>
          </select>
        </div>

        {isNewCourt && (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginTop: 12 }}>
            <div className="field">
              <label htmlFor="createclinicdialog-court-name">Court name</label>
              <input id="createclinicdialog-court-name" className="input" placeholder="Court 2" value={courtName} onChange={(e) => setCourtName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="createclinicdialog-venue">Venue</label>
              <input id="createclinicdialog-venue" className="input" placeholder="Kallang Tennis Hub" value={courtAddress} onChange={(e) => setCourtAddress(e.target.value)} />
            </div>
          </div>
        )}

        {error && <p style={{ fontSize: 12.5, marginTop: 10, color: "var(--color-danger)" }}>{error}</p>}

        <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 18, padding: 12 }} disabled={isSaving} onClick={onSave}>
          {isSaving ? "Saving…" : slot ? "Save changes" : "Create clinic"}
        </button>
        <button type="button" className="btn btn-outline btn-block" style={{ marginTop: 8, padding: 11 }} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
