// Shared amount parsing for the create-bounty and fund flows
// (blueprint §4, P1 Transaction UX).
//
// Human input is GNOT with up to 6 decimal places; the realm works in
// integer ugnot (1 GNOT = 1_000_000 ugnot). The conversion uses BigInt so
// no float rounding can slip a wrong amount into a realm call —
// `Number("0.1") * 1_000_000` is exact, but `Number("19.99") * 1_000_000`
// style inputs are not worth trusting to floats at all.
//
// Rejected, with a human-readable reason each time:
//   - empty / malformed (letters, commas, exponents, multiple dots,
//     a unit suffix such as "100 GNOT" or "100ugnot" — a denomination
//     mismatch: this parser takes bare GNOT only)
//   - negative, or zero where a positive amount is required
//   - more than 6 decimal places (excessive precision — below 1 ugnot)
//   - an amount too large to represent as a safe integer number of ugnot
import { UGNOT_PER_GNOT } from "./config";
import { formatGnot } from "./gno";

export class AmountParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AmountParseError";
  }
}

/** Bare GNOT: digits, optionally a dot with 1–6 decimals. No sign, no
 * units, no commas, no exponents — anything else is malformed input,
 * not an amount. */
const GNOT_AMOUNT_RE = /^(\d+)(?:\.(\d{1,6}))?$/;

export interface ParsedGnotAmount {
  /** Integer base units for the realm call. */
  ugnot: number;
  /** Canonical GNOT display, e.g. "15" or "0.5". */
  gnot: string;
}

export interface ParseGnotOptions {
  /** Allow exactly zero (default false — most flows need a positive amount). */
  allowZero?: boolean;
}

/**
 * Parse a user-typed GNOT amount into integer ugnot. Throws
 * AmountParseError with a human-readable reason for every rejection.
 */
export function parseGnotAmount(
  input: string,
  { allowZero = false }: ParseGnotOptions = {},
): ParsedGnotAmount {
  const raw = input.trim();
  if (!raw) {
    throw new AmountParseError("Enter an amount in GNOT.");
  }
  const m = GNOT_AMOUNT_RE.exec(raw);
  if (!m) {
    throw new AmountParseError(
      `"${input.trim()}" is not a valid GNOT amount — use digits with at most 6 decimal places and no units, commas or exponents.`,
    );
  }
  const whole = BigInt(m[1]);
  const frac = m[2] ? BigInt(m[2].padEnd(6, "0")) : BigInt(0);
  const ugnot = whole * BigInt(UGNOT_PER_GNOT) + frac;
  if (ugnot === BigInt(0) && !allowZero) {
    throw new AmountParseError("Amount must be greater than zero.");
  }
  if (ugnot > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new AmountParseError("Amount is too large.");
  }
  const asNumber = Number(ugnot);
  return { ugnot: asNumber, gnot: formatGnot(asNumber) };
}

/**
 * Validate an amount that is already in integer ugnot (e.g. a bounty's
 * stored budget before a fund call). Returns it unchanged. Throws
 * AmountParseError for non-integers, negatives, zero where disallowed,
 * and values beyond the safe-integer range.
 */
export function parseUgnotAmount(
  value: number,
  { allowZero = false }: ParseGnotOptions = {},
): number {
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    throw new AmountParseError("Amount must be a whole number of ugnot.");
  }
  if (value < 0 || (value === 0 && !allowZero)) {
    throw new AmountParseError("Amount must be greater than zero.");
  }
  if (value > Number.MAX_SAFE_INTEGER) {
    throw new AmountParseError("Amount is too large.");
  }
  return value;
}
