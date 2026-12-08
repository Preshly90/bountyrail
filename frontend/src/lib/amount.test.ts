// Unit tests for the shared amount parser (src/lib/amount.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AmountParseError,
  parseGnotAmount,
  parseUgnotAmount,
} from "./amount";

test("parseGnotAmount converts whole and fractional GNOT to ugnot", () => {
  assert.deepEqual(parseGnotAmount("100"), { ugnot: 100_000_000, gnot: "100" });
  assert.deepEqual(parseGnotAmount("0.5"), { ugnot: 500_000, gnot: "0.5" });
  assert.deepEqual(parseGnotAmount("10.25"), {
    ugnot: 10_250_000,
    gnot: "10.25",
  });
  // 1 ugnot — the smallest representable amount.
  assert.deepEqual(parseGnotAmount("0.000001"), {
    ugnot: 1,
    gnot: "0.000001",
  });
  // Surrounding whitespace is tolerated.
  assert.equal(parseGnotAmount("  15  ").ugnot, 15_000_000);
});

test("parseGnotAmount rejects malformed input", () => {
  const malformed = [
    "",
    "   ",
    "abc",
    "1.2.3",
    ".5",
    "5.",
    "1,000",
    "1e3",
    "0x10",
    "+5",
    "NaN",
    "Infinity",
  ];
  for (const input of malformed) {
    assert.throws(
      () => parseGnotAmount(input),
      AmountParseError,
      JSON.stringify(input),
    );
  }
});

test("parseGnotAmount rejects negative and zero amounts by default", () => {
  // Negatives are malformed (no sign allowed); zeros fail the positivity check.
  for (const input of ["-5", "-0.000001"]) {
    assert.throws(() => parseGnotAmount(input), AmountParseError, input);
  }
  for (const input of ["0", "0.0", "0.000000"]) {
    assert.throws(
      () => parseGnotAmount(input),
      /greater than zero/,
      JSON.stringify(input),
    );
  }
  // Zero is allowed only when the caller opts in.
  assert.equal(parseGnotAmount("0", { allowZero: true }).ugnot, 0);
});

test("parseGnotAmount rejects excessive precision (below 1 ugnot)", () => {
  for (const input of ["0.0000001", "1.1234567", "10.0000005"]) {
    assert.throws(
      () => parseGnotAmount(input),
      /at most 6 decimal places/,
      JSON.stringify(input),
    );
  }
});

test("parseGnotAmount rejects a denomination mismatch (unit suffix)", () => {
  for (const input of ["100 GNOT", "100GNOT", "100ugnot", "100 ugnot", "15 gnot"]) {
    assert.throws(
      () => parseGnotAmount(input),
      AmountParseError,
      JSON.stringify(input),
    );
  }
});

test("parseGnotAmount rejects amounts too large for a safe integer", () => {
  // 2^53 ugnot is beyond Number.MAX_SAFE_INTEGER.
  assert.throws(
    () => parseGnotAmount("9007199254740993"),
    /too large/,
  );
});

test("parseUgnotAmount validates integer ugnot amounts", () => {
  assert.equal(parseUgnotAmount(15_000_000), 15_000_000);
  assert.equal(parseUgnotAmount(0, { allowZero: true }), 0);
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => parseUgnotAmount(bad), AmountParseError, String(bad));
  }
  assert.throws(
    () => parseUgnotAmount(Number.MAX_SAFE_INTEGER + 1),
    /too large/,
  );
});
