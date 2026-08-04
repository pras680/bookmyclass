import Foundation

/// Builds a Singapore PayNow QR payload string, per the SGQR / "EMV QR Code
/// Specification for Payment Systems" that every PayNow QR (the ones on
/// hawker stall stickers, invoices, etc.) follows — this is a publicly
/// published standard (MAS/ABS), not a private/paid API. Scanning the
/// resulting string with any Singapore banking app should resolve it as a
/// normal PayNow payment request.
///
/// This generates a **static** QR: the payee (mobile number) is fixed, but
/// the amount is left editable — the student types the amount themselves in
/// their banking app (see PayNowInfoSheet's "Amount due" display). PayNow
/// has no public API to verify a payment landed, so — same as before this
/// change — the coach still confirms manually after checking their bank app.
enum PayNowQRBuilder {
    /// `mobileNumber` must be in E.164 format ("+65XXXXXXXX").
    static func staticPayload(mobileNumber: String) -> String {
        let merchantAccountInfo =
            tlv("00", "SG.PAYNOW")
            + tlv("01", "1")   // proxy type: "1" = mobile number ("0" = UEN)
            + tlv("02", mobileNumber)
            + tlv("03", "1")   // amount editable by the payer (this is a static/reusable QR)

        var payload = ""
        payload += tlv("00", "01")                  // Payload Format Indicator
        payload += tlv("01", "11")                  // Point of Initiation Method: "11" = static
        payload += tlv("26", merchantAccountInfo)    // PayNow Merchant Account Info template
        payload += tlv("52", "0000")                 // Merchant Category Code (unclassified)
        payload += tlv("53", "702")                  // Transaction Currency: SGD (ISO 4217 numeric)
        payload += tlv("58", "SG")                   // Country Code
        payload += tlv("59", "BookMyClass")           // Merchant Name (25-char EMV limit)
        payload += tlv("60", "Singapore")             // Merchant City
        payload += "6304"                             // CRC tag ("63") + fixed length ("04")
        return payload + crc16CCITT(payload)
    }

    private static func tlv(_ id: String, _ value: String) -> String {
        let length = String(format: "%02d", value.utf8.count)
        return id + length + value
    }

    /// CRC-16/CCITT-FALSE (initial value 0xFFFF, polynomial 0x1021) — the
    /// checksum algorithm the EMV QR Code spec requires, as 4 uppercase hex
    /// digits, computed over everything up to and including the "6304" tag.
    private static func crc16CCITT(_ input: String) -> String {
        var crc: UInt16 = 0xFFFF
        for byte in input.utf8 {
            crc ^= UInt16(byte) << 8
            for _ in 0..<8 {
                crc = (crc & 0x8000) != 0 ? (crc << 1) ^ 0x1021 : crc << 1
            }
        }
        return String(format: "%04X", crc)
    }
}
