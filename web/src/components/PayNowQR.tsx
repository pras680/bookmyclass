import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { PAYNOW_PAYEE_MOBILE_NUMBER, payNowStaticPayload } from "@bookmyclass/shared";

/// Renders a real, scannable PayNow QR code — web counterpart to
/// PayNowQRCodeView in
/// ios/BookMyClass/Sources/BookMyClass/Screens/Shared/PayNowInfoSheet.swift.
/// iOS rasterizes via CoreImage's built-in QR generator; browsers have no
/// built-in equivalent, so this uses the `qrcode` npm package instead —
/// the payload string itself (business logic, not rendering) is shared.
export function PayNowQR({ size = 200 }: { size?: number }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(payNowStaticPayload(PAYNOW_PAYEE_MOBILE_NUMBER), { width: size * 2, margin: 1 })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [size]);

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
        }}
      >
        <span className="text-muted">QR unavailable</span>
      </div>
    );
  }

  return <img src={dataUrl} width={size} height={size} style={{ border: "1px solid var(--color-divider)" }} alt="PayNow QR code" />;
}
