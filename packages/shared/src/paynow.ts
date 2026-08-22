// Builds a Singapore PayNow QR payload string, per the SGQR / "EMV QR Code
// Specification for Payment Systems" that every PayNow QR (hawker stall
// stickers, invoices, etc.) follows — a publicly published standard
// (MAS/ABS), not a private/paid API. Scanning the resulting string with any
// Singapore banking app resolves it as a normal PayNow payment request.
// Ported 1:1 from
// ios/BookMyClass/Sources/BookMyClass/Services/PayNowQRBuilder.swift —
// keep the two in sync if the payload format changes.
//
// This generates a **static** QR: the payee (mobile number) is fixed, but
// the amount is left editable — the student types the amount themselves in
// their banking app. PayNow has no public API to verify a payment landed,
// so the coach still confirms manually after checking their bank app (see
// business.ts's payment-status helpers).

/// @deprecated Documentation of the E.164 format only — DO NOT use as a
/// runtime fallback. Each coach now has their own real number
/// (`profiles.paynow_mobile_number`, see the multi-coach migrations); a
/// wrong/placeholder number here would silently misroute real money.
/// Every call site must pass a specific coach's own number, and render an
/// empty/"not set up" state when it's null — never fall back to this.
export const PAYNOW_PAYEE_MOBILE_NUMBER = "+6500000000";

function tlv(id: string, value: string): string {
  const length = String(new TextEncoder().encode(value).length).padStart(2, "0");
  return id + length + value;
}

/// CRC-16/CCITT-FALSE (initial value 0xFFFF, polynomial 0x1021) — the
/// checksum algorithm the EMV QR Code spec requires, as 4 uppercase hex
/// digits, computed over everything up to and including the "6304" tag.
function crc16CCITT(input: string): string {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(input)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

/// `mobileNumber` must be in E.164 format ("+65XXXXXXXX").
export function payNowStaticPayload(mobileNumber: string): string {
  const merchantAccountInfo =
    tlv("00", "SG.PAYNOW") +
    tlv("01", "1") + // proxy type: "1" = mobile number ("0" = UEN)
    tlv("02", mobileNumber) +
    tlv("03", "1"); // amount editable by the payer (this is a static/reusable QR)

  let payload = "";
  payload += tlv("00", "01"); // Payload Format Indicator
  payload += tlv("01", "11"); // Point of Initiation Method: "11" = static
  payload += tlv("26", merchantAccountInfo); // PayNow Merchant Account Info template
  payload += tlv("52", "0000"); // Merchant Category Code (unclassified)
  payload += tlv("53", "702"); // Transaction Currency: SGD (ISO 4217 numeric)
  payload += tlv("58", "SG"); // Country Code
  payload += tlv("59", "BookMyClass"); // Merchant Name (25-char EMV limit)
  payload += tlv("60", "Singapore"); // Merchant City
  payload += "6304"; // CRC tag ("63") + fixed length ("04")
  return payload + crc16CCITT(payload);
}
