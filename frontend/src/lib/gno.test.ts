// Unit tests for the Gno read client (src/lib/gno.ts).
// Fixtures are REAL payloads captured from local gnodev v1.8.1 (bounty #1,
// created and updated by gnokey in the Phase 2 read/write probes), not
// hand-written shapes — so the parsers are asserted against the chain's
// actual wire format.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  dateFromDeadlineHeight,
  deadlineHeightFromDate,
  extractRealmError,
  formatGnot,
  gnoIntValue,
  gnoObjectId,
  gnoStringValue,
  gnotToUgnot,
  parseBounty,
  parseSettlement,
  parseSubmission,
  type GnoTypedValue,
} from "./gno";

const fixtures = join(dirname(fileURLToPath(import.meta.url)), "__fixtures__");
function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixtures, name), "utf8"));
}

test("gnoIntValue decodes base64 little-endian int64; missing N is 0", () => {
  assert.equal(gnoIntValue({ N: "AQAAAAAAAAA=" }), 1);
  assert.equal(gnoIntValue({ N: "AOH1BQAAAAA=" }), 100_000_000);
  assert.equal(gnoIntValue({ N: "oIYBAAAAAAA=" }), 100_000);
  assert.equal(gnoIntValue({}), 0);
  assert.equal(gnoIntValue({ T: { value: "32" } }), 0);
});

test("gnoStringValue reads V.value; gnoObjectId reads the RefValue ObjectID", () => {
  assert.equal(gnoStringValue({ V: { value: "draft" } }), "draft");
  assert.equal(gnoStringValue({}), "");
  assert.equal(
    gnoObjectId({ V: { ObjectID: "04819cac0c2f8832583531444fe27e5be03e0c8c:79" } }),
    "04819cac0c2f8832583531444fe27e5be03e0c8c:79",
  );
  assert.throws(() => gnoObjectId({}), /ObjectID/);
});

test("qeval GetBountyCount fixture parses to 1", () => {
  const payload = loadFixture("qeval-count.json") as { results: GnoTypedValue[] };
  assert.equal(payload.results.length, 1);
  assert.equal(gnoIntValue(payload.results[0]), 1);
});

test("qeval GetBounty(1) fixture yields the bounty ObjectID", () => {
  const payload = loadFixture("qeval-getbounty1.json") as {
    results: GnoTypedValue[];
  };
  assert.equal(payload.results.length, 1);
  assert.equal(
    gnoObjectId(payload.results[0]),
    "04819cac0c2f8832583531444fe27e5be03e0c8c:79",
  );
});

test("parseBounty decodes the real qobject fixture (bounty #1, closed)", () => {
  const payload = loadFixture("qobject-bounty1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const b = parseBounty(payload.value.Fields);
  assert.equal(b.id, 1);
  assert.equal(b.owner, "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
  assert.equal(b.reviewer, "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
  assert.equal(b.title, "Fix the realm README (updated)");
  assert.equal(b.description, "Update the realm README with Phase 2 status");
  assert.deepEqual(b.skills, ["Gno", "Docs"]);
  assert.equal(b.budgetUgnot, 100_000_000);
  assert.equal(b.deadlineHeight, 200_000);
  assert.equal(b.criteria, "README lists Phase 2 as done");
  assert.equal(b.status, "closed");
  assert.equal(b.fundedUgnot, 0);
  assert.equal(b.createdHeight, 3);
});

test("parseBounty rejects a wrong field count", () => {
  assert.throws(() => parseBounty([]), /expected 12/);
});

// --- Phase 3: Settlement / Submission parsers -----------------------------
// Fixtures are REAL payloads captured from local gnodev v1.8.1 after the
// Phase 3 live probe released bounty #3's escrow to submission #1 — so
// the parsers are asserted against the chain's actual wire format, like
// parseBounty above.

test("parseSettlement decodes the real qobject fixture (settlement #1, paid)", () => {
  const payload = loadFixture("qobject-settlement1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const s = parseSettlement(payload.value.Fields);
  assert.equal(s.id, 1);
  assert.equal(s.submissionId, 1);
  assert.equal(s.bountyId, 3);
  assert.equal(s.recipient, "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun");
  assert.equal(s.amountUgnot, 1_000_000);
  assert.equal(s.paidHeight, 21);
});

test("parseSettlement rejects a wrong field count", () => {
  assert.throws(() => parseSettlement([]), /expected 6/);
});

test("parseSubmission decodes the real qobject fixture (submission #1, approved)", () => {
  const payload = loadFixture("qobject-submission1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const s = parseSubmission(payload.value.Fields);
  assert.equal(s.id, 1);
  assert.equal(s.bountyId, 3);
  assert.equal(s.developer, "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun");
  assert.equal(s.evidenceHash, "bafyprobehash3");
  assert.equal(s.evidenceRef, "https://example.invalid/evidence-3");
  assert.equal(s.status, "approved");
  assert.equal(s.reason, "");
  assert.equal(s.createdHeight, 11);
  assert.equal(s.decidedHeight, 13);
});

test("parseSubmission rejects a wrong field count", () => {
  assert.throws(() => parseSubmission([]), /expected 9/);
});

test("deadline height <-> date round-trips at the measured block time", () => {
  const now = Date.now();
  const height = deadlineHeightFromDate(
    new Date(now + 24 * 60 * 60 * 1000),
    1_000_000,
    3.38,
  );
  // 24h / 3.38s ≈ 25,562 blocks + 30 safety blocks.
  assert.ok(height > 1_000_000 + 25_000 && height < 1_000_000 + 26_000);
  const back = dateFromDeadlineHeight(height, 1_000_000, 3.38);
  const deltaMs = back.getTime() - (now + 24 * 60 * 60 * 1000);
  // Overshoot is the +30 safety blocks plus at most one ceil block:
  // 30 * 3.38s ≈ 101.4s, up to ~104.8s.
  assert.ok(deltaMs >= 100_000 && deltaMs < 110_000, `delta ${deltaMs}ms`);
  assert.throws(
    () => deadlineHeightFromDate(new Date(now - 1000), 100, 3.4),
    /future/,
  );
});

test("gnot <-> ugnot conversion", () => {
  assert.equal(gnotToUgnot(100), 100_000_000);
  assert.equal(gnotToUgnot(2.5), 2_500_000);
  assert.equal(formatGnot(100_000_000), "100");
  assert.equal(formatGnot(2_500_000), "2.5");
  assert.equal(formatGnot(1), "0.000001");
  assert.throws(() => gnotToUgnot(0), /positive/);
  assert.throws(() => gnotToUgnot(-5), /positive/);
});

test("extractRealmError pulls the realm message out of a Gno log", () => {
  const log =
    '--= Error =--\nData: vm.InvalidPkgPathError{abciError:vm.abciError{}}\nMsg Traces:\n    0  /gnoroot/gno.land/pkg/sdk/vm/errors.go:89 - package not found: gno.land/r/bountyrail/bountyrail';
  assert.equal(
    extractRealmError(
      'log:--= Error =--\nData: vm.panicError{value:"caller is not the bounty owner", format:"caller is not the bounty owner"}',
    ),
    "caller is not the bounty owner",
  );
  assert.ok(extractRealmError(log)?.includes("InvalidPkgPathError"));
});
