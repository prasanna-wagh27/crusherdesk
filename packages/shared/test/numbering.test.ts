import { describe, expect, it } from "vitest";
import {
  challanSeriesPrefix,
  deviceCodeFromIndex,
  formatChallanNo,
  formatInvoiceNo,
  invoicePrefix,
  isAssignableDeviceCode,
  nextDeviceCode,
  parseChallanNo,
} from "../src/numbering.ts";

describe("challan numbers", () => {
  it("matches the Tech Doc example A1GR-003-000457", () => {
    expect(formatChallanNo(challanSeriesPrefix("A1", true, true), "003", 457)).toBe("A1GR-003-000457");
  });

  it("non-GST, non-royalty prefix", () => {
    expect(challanSeriesPrefix("B", false, false)).toBe("BN-");
  });

  it("reserves WEB and SRV so no device can collide with server series", () => {
    expect(isAssignableDeviceCode("WEB")).toBe(false);
    expect(isAssignableDeviceCode("SRV")).toBe(false);
    expect(isAssignableDeviceCode("003")).toBe(true);
    expect(isAssignableDeviceCode("ab1")).toBe(false);
  });

  it("device codes are base36, 000..ZZZ", () => {
    expect(deviceCodeFromIndex(0)).toBe("000");
    expect(deviceCodeFromIndex(35)).toBe("00Z");
    expect(deviceCodeFromIndex(36 ** 3 - 1)).toBe("ZZZ");
    expect(() => deviceCodeFromIndex(36 ** 3)).toThrow(RangeError);
  });
});

describe("invoice numbers", () => {
  it("matches the Tech Doc examples", () => {
    expect(formatInvoiceNo(invoicePrefix("A1", "gst"), "2627", 42)).toBe("A1/2627/0042");
    expect(formatInvoiceNo(invoicePrefix("A1", "non_gst"), "2627", 42)).toBe("A1-N/2627/0042");
  });

  it("stays within 16 characters at the limits (3-char plant: GST 6-digit seq, non-GST 5-digit)", () => {
    expect(formatInvoiceNo(invoicePrefix("ABC", "gst"), "2627", 999_999)).toBe("ABC/2627/999999");
    const no = formatInvoiceNo(invoicePrefix("ABC", "non_gst"), "2627", 99_999);
    expect(no).toBe("ABC-N/2627/99999");
    expect(no.length).toBeLessThanOrEqual(16);
  });
});

describe("device codes and challan parsing (sync)", () => {
  it("next device code skips the reserved server series codes", () => {
    expect(nextDeviceCode(null)).toBe("001");
    expect(nextDeviceCode("00Z")).toBe("010");
    expect(nextDeviceCode("SRU")).toBe("SRW"); // SRV is never issued
    expect(nextDeviceCode("WEA")).toBe("WEC"); // WEB is never issued
    expect(() => nextDeviceCode("ZZZ")).toThrow(RangeError);
  });

  it("parses what formatChallanNo writes", () => {
    expect(parseChallanNo("A1GR-003-000457")).toEqual({
      prefix: "A1GR",
      plantCode: "A1",
      gst: true,
      royalty: true,
      deviceCode: "003",
      seq: 457,
    });
    expect(parseChallanNo("BN--SRV-000001")).toMatchObject({ prefix: "BN-", deviceCode: "SRV", seq: 1 });
    expect(parseChallanNo("A1GR-003-000000")).toBeNull();
    expect(parseChallanNo("A1GR-03-000001")).toBeNull();
    expect(parseChallanNo("a1GR-003-000001")).toBeNull();
  });
});
