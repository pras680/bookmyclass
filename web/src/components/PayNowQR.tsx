import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { payNowStaticPayload } from "@bookmyclass/shared";

/// Renders a real, scannable PayNow QR code — web counterpart to
/// PayNowQRCodeView in
/// ios/BookMyClass/Sources/BookMyClass/Screens/Shared/PayNowInfoSheet.swift.
/// iOS rasterizes via CoreImage's built-in QR generator; browsers have no
/// built-in equivalent, so this uses the `qrcode` npm package instead —
/// the payload string itself (business logic, not rendering) is shared.
///
/// `mobileNumber` is the *specific* coach's own PayNow number
/// (`profiles.paynow_mobile_number`) — never the old hardcoded
/// PAYNOW_PAYEE_MOBILE_NUMBER placeholder, which every coach would
/// otherwise show identically. Null (not set up yet) renders a plain
/// placeholder instead of generating a QR for the wrong account.
export function PayNowQR({ mobileNumber, size = 200 }: { mobileNumber: string | null; size?: number }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!mobileNumber) {
      setDataUrl(null);
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(payNowStaticPayload(mobileNumber), { width: size * 2, margin: 1 })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [mobileNumber, size]);

  if (!dataUrl) {
    return (
      <div
        style={{
          width: size,
          height: size,
          background: "var(--color-surface)",
          border: "1px solid var(--color-divider)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          textAlign: "center",
          padding: 8,
        }}
      >
        <span className="text-muted">{mobileNumber ? "QR unavailable" : "Coach hasn't set up PayNow yet"}</span>
      </div>
    );
  }

  return <img src={dataUrl} width={size} height={size} style={{ border: "1px solid var(--color-divider)" }} alt="PayNow QR code" />;
}
