import { translate } from "@crusherdesk/i18n";
import { describe, expect, it, vi } from "vitest";
import { backTarget, cameraStep, shouldAutoPrint, signOutPrompt, syncPill } from "../src/core/cabin-ui.ts";
import {
  dieselPrefill,
  ownerSections,
  photoRequired,
  proofPhoto,
  statementRange,
} from "../src/core/operations.ts";
import { checkPin, createPin, PIN_LIMIT, PIN_ROUNDS, pinSetupStep } from "../src/core/pin.ts";
import { type CabinSession, loginLanguageStore } from "../src/core/session.ts";
import { TripIssue } from "../src/core/trip.ts";

const withSettings = (settings: Record<string, unknown> | null) =>
  ({ me: { plants: [{ id: "plant", settings }] } }) as unknown as CabinSession;

describe("camera permission", () => {
  it("opens the camera once granted and asks while Android still shows its prompt", () => {
    expect(cameraStep({ granted: true, canAskAgain: false })).toBe("camera");
    expect(cameraStep({ granted: false, canAskAgain: true })).toBe("ask");
  });
  it("sends a permanently denied camera to the app's settings instead of a dead Allow button", () => {
    expect(cameraStep({ granted: false, canAskAgain: false })).toBe("settings");
  });
  it("shows nothing to press while the permission is still being read", () => {
    expect(cameraStep(null)).toBe("loading");
    expect(cameraStep(undefined)).toBe("loading");
  });
});

describe("optional proof photos while storage pauses photos", () => {
  const paused = vi.fn(async () => {
    throw new TripIssue("cabin.photosPaused");
  });

  it("queues the photo normally", async () => {
    const prepare = vi.fn(async (photo: string) => `att-${photo}`);
    await expect(proofPhoto("p1", false, prepare)).resolves.toEqual({ attachment: "att-p1", dropped: false });
    expect(prepare).toHaveBeenCalledWith("p1");
  });

  it("saves without a photo when none was taken, without touching storage", async () => {
    const prepare = vi.fn(async () => "never");
    await expect(proofPhoto(undefined, true, prepare)).resolves.toEqual({ dropped: false });
    await expect(proofPhoto("", false, prepare)).resolves.toEqual({ dropped: false });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("drops an optional photo when photos are paused, so the entry still saves", async () => {
    await expect(proofPhoto("p1", false, paused)).resolves.toEqual({ dropped: true });
  });

  it("waives a required photo when photos are paused, so a full phone still saves (flagged)", async () => {
    await expect(proofPhoto("p1", true, paused)).resolves.toEqual({ dropped: false, skipped: true });
    const prepare = vi.fn(async () => "never");
    await expect(proofPhoto(undefined, true, prepare, true)).resolves.toEqual({
      dropped: false,
      skipped: true,
    });
    await expect(proofPhoto(undefined, false, prepare, true)).resolves.toEqual({ dropped: false });
    expect(prepare).not.toHaveBeenCalled();
  });

  it("never hides other failures", async () => {
    const broken = async () => {
      throw new Error("disk");
    };
    await expect(proofPhoto("p1", false, broken)).rejects.toThrow("disk");
    const other = async () => {
      throw new TripIssue("cabin.operationFailed");
    };
    await expect(proofPhoto("p1", false, other)).rejects.toThrow("cabin.operationFailed");
  });

  it("reads the plant's photo rule per kind, off when the plant has none", () => {
    const session = withSettings({ photoRequired: { fuel: true, boulder: false } });
    expect(photoRequired(session, "plant", "fuel")).toBe(true);
    expect(photoRequired(session, "plant", "boulder")).toBe(false);
    expect(photoRequired(session, "plant", "expense")).toBe(false);
    expect(photoRequired(session, "other-plant", "fuel")).toBe(false);
    expect(photoRequired(withSettings(null), "plant", "fuel")).toBe(false);
    expect(photoRequired(withSettings({}), "plant", "boulder")).toBe(false);
  });
});

describe("customer statement dates", () => {
  it("accepts a real range, including a single day", () => {
    expect(statementRange("2026-11-01", "2026-11-30")).toBeNull();
    expect(statementRange("2026-12-05", "2026-12-05")).toBeNull();
    expect(statementRange("2028-02-29", "2028-03-01")).toBeNull(); // leap day
  });
  it("explains a mistyped or impossible date", () => {
    for (const bad of [
      "",
      "2026-1-05",
      "05-12-2026",
      "2026/12/05",
      "2026-13-01",
      "2026-02-30",
      "2027-02-29",
      "abcd-ef-gh",
      " 2026-12-05",
    ])
      expect(statementRange(bad, "2026-12-31"), bad).toBe("cabin.dateInvalid");
    expect(statementRange("2026-12-01", "2026-12-32")).toBe("cabin.dateInvalid");
  });
  it("refuses From after To", () => {
    expect(statementRange("2026-12-06", "2026-12-05")).toBe("cabin.dateOrder");
    expect(statementRange("2027-01-01", "2026-12-31")).toBe("cabin.dateOrder");
  });
});

describe("owner screen headings", () => {
  const data = (overdue: number, alerts: string[], items: number) =>
    ({
      dashboard: {
        top_overdue: Array.from({ length: overdue }, (_, i) => ({ party_id: `p${i}` })),
        alerts: alerts.map((type) => ({ type })),
      },
      items: Array.from({ length: items }, () => ({})),
    }) as unknown as Parameters<typeof ownerSections>[0];
  it("hides both headings when nothing is overdue or needs attention", () => {
    expect(ownerSections(data(0, [], 0))).toEqual({ overdue: false, attention: false });
  });
  it("hides Needs attention when the only alerts are kinds the phone does not list", () => {
    expect(ownerSections(data(0, ["something_else"], 0)).attention).toBe(false);
  });
  it("shows each heading only with something under it", () => {
    expect(ownerSections(data(2, [], 0))).toEqual({ overdue: true, attention: false });
    expect(ownerSections(data(0, ["low_stock"], 0))).toEqual({ overdue: false, attention: true });
    expect(ownerSections(data(0, ["low_royalty"], 0)).attention).toBe(true);
    expect(ownerSections(data(0, [], 1)).attention).toBe(true);
  });
});

describe("expense typed as Diesel", () => {
  it("carries the amount and a cash or UPI method into the Diesel Log", () => {
    expect(dieselPrefill("1500.50", "cash")).toEqual({ amount: "1500.50", payMethod: "cash" });
    expect(dieselPrefill("800", "upi")).toEqual({ amount: "800", payMethod: "upi" });
  });
  it("keeps the amount but no method the Diesel Log does not have", () => {
    expect(dieselPrefill("800", "cheque")).toEqual({ amount: "800" });
    expect(dieselPrefill("800", "bank")).toEqual({ amount: "800" });
  });
  it("passes an empty amount through, so nothing is invented", () => {
    expect(dieselPrefill("", "cash")).toEqual({ amount: "", payMethod: "cash" });
  });
});

describe("Android back button", () => {
  it("returns to Home from every other page", () => {
    for (const page of [
      "trip",
      "today",
      "sign",
      "cash",
      "diesel",
      "royalty",
      "owner",
      "settings",
      "support",
      "customers",
    ])
      expect(backTarget(page), page).toBe("home");
  });
  it("leaves Home to Android's default (close the app)", () => {
    expect(backTarget("home")).toBeNull();
  });
});

describe("sync pill", () => {
  it("says all saved only when online with nothing pending", () => {
    expect(syncPill({ online: true, pending: 0 })).toEqual({ key: "cabin.synced", tone: "success" });
  });
  it("says uploading, not waiting for internet, when online with work pending", () => {
    expect(syncPill({ online: true, pending: 3 })).toEqual({ key: "cabin.uploading", tone: "warning" });
  });
  it("puts entries the server turned down first, in red, online or not", () => {
    expect(syncPill({ online: true, pending: 0, rejected: 2 })).toEqual({
      key: "cabin.notSaved",
      tone: "danger",
    });
    expect(syncPill({ online: false, pending: 3, rejected: 1 })).toEqual({
      key: "cabin.notSaved",
      tone: "danger",
    });
  });
  it("waits for the internet when offline, with or without pending work", () => {
    expect(syncPill({ online: false, pending: 3 })).toEqual({ key: "cabin.waiting", tone: "warning" });
    expect(syncPill({ online: false, pending: 0 })).toEqual({ key: "cabin.waiting", tone: "warning" });
  });
  it("reads well in all three languages", () => {
    expect(translate("en", "cabin.uploading", { count: 2 })).toBe("Uploading (2)");
    expect(translate("mr", "cabin.uploading", { count: 2 })).toBe("अपलोड होत आहे (2)");
    expect(translate("hi", "cabin.uploading", { count: 2 })).toBe("अपलोड हो रहा है (2)");
  });
});

describe("sign-out confirmation", () => {
  it("asks plainly when everything is uploaded, and says the phone is cleared", () => {
    expect(signOutPrompt(0)).toEqual({ key: "cabin.signOutConfirm", vars: {}, blocked: false });
    expect(translate("en", "cabin.signOutConfirm")).toMatch(/cleared/);
  });
  it("blocks sign-out with Sync first while entries are not uploaded", () => {
    const prompt = signOutPrompt(4);
    expect(prompt).toEqual({ key: "cabin.signOutSyncFirst", vars: { count: 4 }, blocked: true });
    expect(translate("mr", prompt.key, prompt.vars)).toContain("4 नोंदी");
    expect(translate("en", prompt.key, prompt.vars)).toMatch(/^Sync first: 4 entries are not uploaded/);
  });
});

describe("PIN setup asks twice", () => {
  // Drives the PinScreen's confirm button the way the screen does and saves only a returned PIN.
  async function setUp(entries: string[]) {
    const saved: string[] = [];
    const errors: (string | undefined)[] = [];
    let first: string | null = null;
    for (const entry of entries) {
      const step = pinSetupStep(first, entry);
      first = step.first;
      errors.push(step.error);
      if (step.pin)
        saved.push(JSON.stringify(await createPin(step.pin, "salt", async (p, s) => `${s}:${p}`)));
    }
    return { saved, errors, first };
  }

  it("saves the PIN only after the same digits are entered twice", async () => {
    expect(pinSetupStep(null, "1234")).toEqual({ first: "1234" });
    expect(pinSetupStep("1234", "1234")).toEqual({ first: null, pin: "1234" });
    const run = await setUp(["4829", "4829"]);
    expect(run.saved).toEqual([
      JSON.stringify({ salt: "salt", digest: "salt:4829", failures: 0, rounds: PIN_ROUNDS }),
    ]);
    expect(run.errors).toEqual([undefined, undefined]);
  });

  it("saves nothing on a mismatch and starts over with a clear message", async () => {
    expect(pinSetupStep("1234", "4321")).toEqual({ first: null, error: "cabin.pinMismatch" });
    expect(pinSetupStep("1234", "12345")).toEqual({ first: "1234", error: "cabin.pinLength" });
    expect(pinSetupStep(null, "123456")).toEqual({ first: null, error: "cabin.pinLength" });
    const run = await setUp(["1234", "1243", "5678", "5678"]);
    expect(run.errors).toEqual([undefined, "cabin.pinMismatch", undefined, undefined]);
    expect(run.saved).toHaveLength(1);
    expect(run.saved[0]).toContain("salt:5678");
    expect(translate("mr", "cabin.pinMismatch")).toBe("दोन्ही पिन जुळत नाहीत. पिन पुन्हा ठेवा.");
  });

  it("keeps the 4-digit minimum and digits only, at either step, without losing the first entry", () => {
    expect(pinSetupStep(null, "123")).toEqual({ first: null, error: "cabin.pinLength" });
    expect(pinSetupStep(null, "1234567")).toEqual({ first: null, error: "cabin.pinLength" });
    expect(pinSetupStep(null, "12a4")).toEqual({ first: null, error: "cabin.pinLength" });
    expect(pinSetupStep(null, "")).toEqual({ first: null, error: "cabin.pinLength" });
    expect(pinSetupStep("1234", "12")).toEqual({ first: "1234", error: "cabin.pinLength" });
  });

  it("leaves the 5-try lockout of an existing PIN unchanged", async () => {
    let record = await createPin("1234", "salt", async (p, s) => `${s}:${p}`);
    for (let n = 1; n <= PIN_LIMIT; n++)
      record = (await checkPin("9999", record, async (p, s) => `${s}:${p}`)).record;
    expect(record.failures).toBe(PIN_LIMIT);
    await expect(checkPin("1234", record, async (p, s) => `${s}:${p}`)).resolves.toMatchObject({
      unlocked: false,
      signInAgain: true,
    });
  });
});

describe("login language", () => {
  const storage = (saved: string | null | Error) => {
    const kept = new Map<string, string>();
    if (typeof saved === "string") kept.set("cabin.loginLanguage", saved);
    return {
      kept,
      get: vi.fn(async (key: string) => {
        if (saved instanceof Error) throw saved;
        return kept.get(key) ?? null;
      }),
      set: vi.fn(async (key: string, value: string) => {
        kept.set(key, value);
      }),
    };
  };

  it("starts with no choice (the app falls back to Marathi) and reads a saved one", async () => {
    const fresh = loginLanguageStore(storage(null));
    await fresh.ready;
    expect(fresh.current()).toBeNull();
    const saved = loginLanguageStore(storage("hi"));
    const seen = vi.fn();
    saved.subscribe(seen);
    await saved.ready;
    expect(saved.current()).toBe("hi");
    expect(seen).toHaveBeenCalledTimes(1);
  });

  it("switches at once, tells the screen and keeps the choice", async () => {
    const box = storage(null);
    const store = loginLanguageStore(box);
    const seen = vi.fn();
    const stop = store.subscribe(seen);
    await expect(store.choose("en")).resolves.toBe(true);
    expect(store.current()).toBe("en");
    expect(box.kept.get("cabin.loginLanguage")).toBe("en");
    expect(seen).toHaveBeenCalledTimes(1);
    await store.choose("en"); // same language: no extra re-render
    expect(seen).toHaveBeenCalledTimes(1);
    stop();
    await store.choose("mr");
    expect(seen).toHaveBeenCalledTimes(1);
    // a new start of the app reads it back
    const next = loginLanguageStore(box);
    await next.ready;
    expect(next.current()).toBe("mr");
  });

  it("ignores a damaged or unknown saved value", async () => {
    for (const bad of ["", "fr", "MR", '{"lang":"mr"}']) {
      const store = loginLanguageStore(storage(bad));
      await store.ready;
      expect(store.current(), bad).toBeNull();
    }
  });

  it("keeps working when secure storage fails to read or write", async () => {
    const unreadable = loginLanguageStore(storage(new Error("keystore")));
    await expect(unreadable.ready).resolves.toBeUndefined();
    expect(unreadable.current()).toBeNull();
    const box = storage(null);
    box.set.mockRejectedValueOnce(new Error("keystore"));
    const unwritable = loginLanguageStore(box);
    await expect(unwritable.choose("hi")).resolves.toBe(false);
    expect(unwritable.current()).toBe("hi"); // still used until the app closes
  });

  it("does not let a slow read overwrite a choice made meanwhile", async () => {
    let release: (value: string) => void = () => undefined;
    const slow = {
      get: vi.fn(() => new Promise<string | null>((resolve) => (release = resolve))),
      set: vi.fn(async () => undefined),
    };
    const store = loginLanguageStore(slow);
    await store.choose("en");
    release("hi");
    await store.ready;
    expect(store.current()).toBe("en");
  });

  it("refuses a language the app does not have", async () => {
    const box = storage(null);
    const store = loginLanguageStore(box);
    await expect(store.choose("fr" as never)).resolves.toBe(false);
    expect(store.current()).toBeNull();
    expect(box.set).not.toHaveBeenCalled();
  });

  it("names the three choices in their own script", () => {
    expect((["mr", "hi", "en"] as const).map((id) => translate(id, `lang.${id}`))).toEqual([
      "मराठी",
      "हिंदी",
      "English",
    ]);
  });
});

it("does not auto-print on legacy paired phones or without opt-in, a printer, connection and number", () => {
  const paired = { address: "paired" };
  expect(shouldAutoPrint(paired, true, true)).toBe(false);
  const enabled = { ...paired, autoPrint: true };
  expect(shouldAutoPrint({ ...paired, autoPrint: false }, true, true)).toBe(false);
  expect(shouldAutoPrint({ ...enabled, address: null }, true, true)).toBe(false);
  expect(shouldAutoPrint(enabled, false, true)).toBe(false);
  expect(shouldAutoPrint(enabled, true, false)).toBe(false);
  expect(shouldAutoPrint(enabled, true, true)).toBe(true);
});
