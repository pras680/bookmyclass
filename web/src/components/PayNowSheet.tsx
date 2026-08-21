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
  onClose,
  onConfirmPaid,
}: {
  amount: number;
  coachName: string;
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
          Scan with your banking app · PayNow
        </p>
        <div style={{ display: "flex", justifyContent: "center" }}>
          <PayNowQR size={200} />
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
