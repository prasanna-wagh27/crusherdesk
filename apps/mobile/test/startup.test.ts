import { afterEach, expect, it, vi } from "vitest";

const { register, random } = vi.hoisted(() => ({ register: vi.fn(), random: vi.fn() }));
vi.mock("expo", () => ({ registerRootComponent: register }));
vi.mock("expo-crypto", () => ({ getRandomValues: random }));
vi.mock("../src/App.tsx", async () => {
  // Exercise the original eager import before registration, even though printing now loads it lazily.
  expect(globalThis.crypto.getRandomValues).toBe(random);
  const { decode } = await import("fast-png");
  expect(decode).toBeTypeOf("function");
  return { App: () => null };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it("boots the mobile entry on a UTF-8-only runtime", async () => {
  class Utf8Only extends TextDecoder {
    constructor(label = "utf-8", options?: TextDecoderOptions) {
      if (!/^utf-?8$/i.test(label)) throw new RangeError(label);
      super(label, options);
    }
  }
  vi.stubGlobal("TextDecoder", Utf8Only);
  vi.stubGlobal("crypto", {});
  expect(() => new TextDecoder("latin1")).toThrow(RangeError);
  await import("../src/index.ts");
  expect(register).toHaveBeenCalledWith(expect.any(Function));
  const bytes = Uint8Array.of(0, 65, 128, 233, 255, 0);
  expect(new TextDecoder("latin1").decode(bytes.subarray(1, 5))).toBe("A€éÿ");
  expect(new TextDecoder(" ISO-8859-1 ").decode(new DataView(bytes.buffer, 3, 1))).toBe("é");
  expect(new TextDecoder("windows-1252").decode(bytes.buffer)).toBe("\0A€éÿ\0");
  expect(new TextDecoder().decode(new TextEncoder().encode("मराठी"))).toBe("मराठी");
  expect(() => new TextDecoder("utf-8", { fatal: true }).decode(bytes)).toThrow();
  expect(() => new TextDecoder("unknown")).toThrow(RangeError);
});

it("keeps a full native decoder intact", async () => {
  const native = TextDecoder;
  await import("../src/startup.ts");
  expect(TextDecoder).toBe(native);
});
