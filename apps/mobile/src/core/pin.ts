export const LOCK_AFTER_MS = 120_000;
export const PIN_LIMIT = 5;
export interface Pin {
  salt: string;
  digest: string;
  failures: number;
}
export type PinHash = (pin: string, salt: string) => Promise<string>;

export function mustLock(backgroundAt: number | null, now: number) {
  return backgroundAt !== null && now - backgroundAt >= LOCK_AFTER_MS;
}

export async function createPin(pin: string, salt: string, hash: PinHash): Promise<Pin> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error("cabin.pinLength");
  return { salt, digest: await hash(pin, salt), failures: 0 };
}

export async function checkPin(pin: string, record: Pin, hash: PinHash) {
  const trial = /^\d{4,6}$/.test(pin) ? await hash(pin, record.salt) : "";
  let different = trial.length ^ record.digest.length;
  for (let i = 0; i < record.digest.length; i++)
    different |= (trial.charCodeAt(i) || 0) ^ record.digest.charCodeAt(i);
  const unlocked = different === 0 && record.failures < PIN_LIMIT;
  const failures = unlocked ? 0 : Math.min(PIN_LIMIT, record.failures + 1);
  return { unlocked, signInAgain: failures >= PIN_LIMIT, record: { ...record, failures } };
}

/**
 * PIN setup asks for the PIN twice. `first` is the first entry (null before it); the result is the next
 * `first`, an error key to show, and the PIN to save once both entries match. A mismatch starts over.
 */
export function pinSetupStep(
  first: string | null,
  entry: string,
): { first: string | null; pin?: string; error?: "cabin.pinLength" | "cabin.pinMismatch" } {
  if (!/^\d{4,6}$/.test(entry)) return { first, error: "cabin.pinLength" };
  if (first === null) return { first: entry };
  return entry === first ? { first: null, pin: entry } : { first: null, error: "cabin.pinMismatch" };
}
