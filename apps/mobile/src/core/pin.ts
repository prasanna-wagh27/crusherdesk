export const LOCK_AFTER_MS = 120_000;
export const PIN_LIMIT = 5;
/** Longest wait for a secure-storage read before the screen offers Try again. */
export const PIN_READ_MS = 15_000;
/**
 * PBKDF2 rounds for new PINs. The hash runs in Hermes without a JIT, where 120k rounds froze the PIN pad
 * for 30 s or more on budget phones. The record sits in Android Keystore-backed secure storage and five
 * wrong tries force a full sign-in, so a slow hash adds little and a short one keeps the pad instant.
 */
export const PIN_ROUNDS = 1_000;
/** Rounds used by records saved before `rounds` was stored; such a record is re-saved on its next unlock. */
const LEGACY_ROUNDS = 120_000;
export interface Pin {
  salt: string;
  digest: string;
  failures: number;
  rounds?: number;
}
export type PinHash = (pin: string, salt: string, rounds: number) => Promise<string>;

/** A PIN saved before `rounds` was stored: its one-off check runs the slow legacy hash. */
export const slowPin = (record: Pin | null) =>
  record !== null && (record.rounds ?? LEGACY_ROUNDS) !== PIN_ROUNDS;

/** Wrong tries left before the phone signs out. */
export const triesLeft = (record: Pin) => Math.max(0, PIN_LIMIT - record.failures);

/** A record that sends the next sign-in to PIN setup (finish() drops a PIN with failures). */
export const forgottenPin = (record: Pin): Pin => ({ ...record, failures: PIN_LIMIT });

/** Rejects a promise that has not settled in `ms`, so a stuck secure-storage call cannot freeze the PIN pad. */
export function withinTime<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("cabin.pinSlow")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

export function mustLock(backgroundAt: number | null, now: number) {
  return backgroundAt !== null && now - backgroundAt >= LOCK_AFTER_MS;
}

/**
 * Whether a checked PIN record must be written back. A right PIN with no earlier misses leaves it as it
 * was, and skipping that secure-storage write (slow on budget phones) keeps unlocking quick.
 */
export const pinNeedsSave = (saved: Pin | null, record: Pin) =>
  saved === null ||
  saved.digest !== record.digest ||
  saved.salt !== record.salt ||
  saved.failures !== record.failures ||
  saved.rounds !== record.rounds;

export async function createPin(pin: string, salt: string, hash: PinHash): Promise<Pin> {
  if (!/^\d{4}$/.test(pin)) throw new Error("cabin.pinLength");
  return { salt, digest: await hash(pin, salt, PIN_ROUNDS), failures: 0, rounds: PIN_ROUNDS };
}

export async function checkPin(pin: string, record: Pin, hash: PinHash) {
  const rounds = record.rounds ?? LEGACY_ROUNDS;
  const trial = /^\d{4}$/.test(pin) ? await hash(pin, record.salt, rounds) : "";
  let different = trial.length ^ record.digest.length;
  for (let i = 0; i < record.digest.length; i++)
    different |= (trial.charCodeAt(i) || 0) ^ record.digest.charCodeAt(i);
  const unlocked = different === 0 && record.failures < PIN_LIMIT;
  const failures = unlocked ? 0 : Math.min(PIN_LIMIT, record.failures + 1);
  const next =
    unlocked && rounds !== PIN_ROUNDS ? await createPin(pin, record.salt, hash) : { ...record, failures };
  return { unlocked, signInAgain: failures >= PIN_LIMIT, record: next };
}

/**
 * PIN setup asks for the PIN twice. `first` is the first entry (null before it); the result is the next
 * `first`, an error key to show, and the PIN to save once both entries match. A mismatch starts over.
 */
export function pinSetupStep(
  first: string | null,
  entry: string,
): { first: string | null; pin?: string; error?: "cabin.pinLength" | "cabin.pinMismatch" } {
  if (!/^\d{4}$/.test(entry)) return { first, error: "cabin.pinLength" };
  if (first === null) return { first: entry };
  return entry === first ? { first: null, pin: entry } : { first: null, error: "cabin.pinMismatch" };
}
