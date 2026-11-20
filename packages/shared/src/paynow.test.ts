import { describe, expect, it } from "vitest";
import { payNowStaticPayload } from "./paynow.js";

// Independent reference CRC-16/CCITT-FALSE, checked against the standard
// "123456789" -> 0x29B1 test vector before being used to verify the payload.
function referenceCrc(input: string): number {
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(input)) {
    for (let bit = 7; bit >= 0; bit--) {
      const top = (crc >> 15) & 1;
      const inBit = (byte >> bit) & 1;
      crc = (crc << 1) & 0xffff;
      if (top ^ inBit) crc ^= 0x1021;
    }
  }
  return crc;
}

/// Parses a flat EMV TLV string into id -> value.
function parseTlv(payload: string): Map<string, string> {
  const fields = new Map<string, string>();
  let i = 0;
  while (i < payload.length) {
    const id = payload.slice(i, i + 2);
    const len = Number(payload.slice(i + 2, i + 4));
    fields.set(id, payload.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return fields;
}

describe("payNowStaticPayload", () => {
  it("reference CRC matches the CCITT-FALSE check value", () => {
    expect(referenceCrc("123456789")).toBe(0x29b1);
  });

  const payload = payNowStaticPayload("+6591234567");

  it("ends with a valid CRC over everything up to and including 6304", () => {
    const body = payload.slice(0, -4);
    expect(body.endsWith("6304")).toBe(true);
    expect(payload.slice(-4)).toBe(referenceCrc(body).toString(16).toUpperCase().padStart(4, "0"));
  });

  it("encodes a static, amount-editable PayNow mobile proxy in SGD", () => {
    const top = parseTlv(payload);
    expect(top.get("00")).toBe("01");
    expect(top.get("01")).toBe("11");
    expect(top.get("53")).toBe("702");
    expect(top.get("58")).toBe("SG");

    const merchant = parseTlv(top.get("26")!);
    expect(merchant.get("00")).toBe("SG.PAYNOW");
    expect(merchant.get("01")).toBe("1");
    expect(merchant.get("02")).toBe("+6591234567");
    expect(merchant.get("03")).toBe("1");
  });

  it("differs per coach number", () => {
    expect(payNowStaticPayload("+6581234567")).not.toBe(payload);
  });
});
