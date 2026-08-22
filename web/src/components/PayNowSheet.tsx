import { PayNowQR } from "./PayNowQR";

/// Web counterpart to the QR modal in
/// claude-design/project/BookMyClass App.dc.html's Payments tab (`qrOpen`).
/// "I've paid — notify coach" calls the same mark_payment_awaiting flow as
/// the standalone "Already paid" button — the mock treats them as the same
/// action (`confirmQrPaid` sets the session to `awaiting_confirmation`,
/// same as the plain "Already paid" button's handler).
export function PayNowSheet({
  amount,
  coachName,
  mobileNumber,
  onClose,
  onConfirmPaid,
}: {
  amount: number;
  coachName: string;
  /// The coach's own PayNow number — null if they haven't set one up yet
  /// (Profile tab), in which case the student can still self-report via
  /// "I've paid", they just can't scan a real QR here.
  mobileNumber: string | null;
  onClose: () => void;
  onConfirmPaid: () => void;
}) {
  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 19 }}>Pay {coachName}</p>
        <p className="text-muted" style={{ marginTop: 6 }}>
          Coaching session
        </p>
        <p style={{ fontFamily: "var(--font-heading)", fontWeight: 700, fontSize: 32, margin: "14px 0 4px" }}>${amount}</p>
        <p className="text-faint" style={{ marginBottom: 16 }}>
          {mobileNumber ? "Scan with your banking app · PayNow" : "Your coach hasn't added a PayNow number yet"}
        </p>
        <div style={{ display: "flex", justifyContent: "center" }}>
          <PayNowQR size={200} mobileNumber={mobileNumber} />
        </div>
        <button type="button" className="btn btn-primary btn-block" style={{ marginTop: 18, padding: 12 }} onClick={onConfirmPaid}>
          I've paid — notify coach
        </button>
        <button type="button" className="btn btn-outline btn-block" style={{ marginTop: 8, padding: 11 }} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
