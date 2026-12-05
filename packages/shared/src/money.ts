/**
 * Integer money and quantity math (Tech Doc §4 "Rounding").
 * Money is paise, quantity is milli-units, rates and factors are integers.
 * Values are plain JS numbers checked with Number.isSafeInteger; BigInt is used
 * only inside the helpers so an intermediate product can never lose precision.
 */

export class UnsafeIntegerError extends Error {
  constructor(label: string) {
    super(`${label} is not a safe integer`);
    this.name = "UnsafeIntegerError";
  }
}

export function assertSafeInt(value: number, label = "value"): number {
  if (!Number.isSafeInteger(value)) throw new UnsafeIntegerError(label);
  return value;
}

function toNumber(value: bigint, label: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new UnsafeIntegerError(label);
  }
  return Number(value);
}

function roundDivBig(a: bigint, b: bigint): bigint {
  if (b === 0n) throw new RangeError("division by zero");
  const negative = a < 0n !== b < 0n;
  const absA = a < 0n ? -a : a;
  const absB = b < 0n ? -b : b;
  const q = (absA * 2n + absB) / (absB * 2n); // half away from zero on magnitudes
  return negative ? -q : q;
}

/** a ÷ b rounded half away from zero (so −2.5 → −3, 2.5 → 3). */
export function roundDiv(a: number, b: number): number {
  assertSafeInt(a, "numerator");
  assertSafeInt(b, "denominator");
  return toNumber(roundDivBig(BigInt(a), BigInt(b)), "result");
}

/** (f1 × f2 × … ) ÷ divisor, rounded once, with no intermediate overflow. */
export function mulRoundDiv(factors: readonly number[], divisor: number): number {
  let product = 1n;
  for (const [i, f] of factors.entries()) {
    assertSafeInt(f, `factor ${i}`);
    product *= BigInt(f);
  }
  assertSafeInt(divisor, "divisor");
  return toNumber(roundDivBig(product, BigInt(divisor)), "result");
}

/**
 * Σ of safe integers, refused (UnsafeIntegerError) once the running total leaves the safe range.
 * A total past 2^53 can only round to another unsafe number, so the check after each add is exact.
 */
export function safeSum(values: readonly number[], label = "sum"): number {
  let total = 0;
  for (const v of values) total = assertSafeInt(total + assertSafeInt(v, label), label);
  return total;
}

export const MILLI = 1000;
/** 1 brass = 100 cft (Tech Doc §11). */
export const CFT_PER_BRASS = 100;
