// Unit tests for the Gno read client (src/lib/gno.ts).
// Fixtures are REAL payloads captured from local gnodev v1.8.1 (bounty #1,
// created and run through the full cycle by gnokey in the Phase 8 probe;
// the ListBounties fixture holds all 65 bounties of that probe chain),
// not hand-written shapes — so the parsers are asserted against the
// chain's actual wire format.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPassport,
  createLoadEpoch,
  dateFromDeadlineHeight,
  deadlineHeightFromDate,
  extractRealmError,
  formatGnot,
  getDisputeBySubmission,
  getSettlementOrNull,
  gnoIntValue,
  gnoObjectId,
  gnoStringValue,
  gnotToUgnot,
  isDisputeNotFound,
  isGnoAddress,
  isSettlementNotFound,
  isTransientReadError,
  listDisputes,
  listSettlements,
  listSubmissions,
  parseBounty,
  parseBountyList,
  parseDeveloperProfile,
  parseDispute,
  parseSettlement,
  parseSubmission,
  pollUntil,
  actionLanded,
  readOptional,
  withReadRetry,
  GnoQueryError,
  RealmNotDeployedError,
  type Bounty,
  type DeveloperProfile,
  type Dispute,
  type GnoTypedValue,
  type Settlement,
  type Submission,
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

test("parseBounty decodes the real qobject fixture (bounty #1, paid, Phase 8 probe)", () => {
  const payload = loadFixture("qobject-bounty1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const b = parseBounty(payload.value.Fields);
  assert.equal(b.id, 1);
  assert.equal(b.owner, "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
  assert.equal(b.reviewer, "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5");
  assert.equal(b.title, "Phase 8 probe bounty");
  assert.equal(b.description, "Probe bounty for the §9 security matrix");
  assert.deepEqual(b.skills, ["gno", "testing"]);
  assert.equal(b.budgetUgnot, 1_000_000);
  assert.equal(b.deadlineHeight, 100_000);
  assert.equal(b.criteria, "Ship a working demo");
  assert.equal(b.status, "paid");
  assert.equal(b.fundedUgnot, 0);
  assert.equal(b.createdHeight, 7);
  // Phase 8 transition heights, recorded on-chain by the probe cycle.
  assert.equal(b.fundedHeight, 9);
  assert.equal(b.openedHeight, 11);
  assert.equal(b.closedHeight, 0);
});

test("parseBounty rejects a wrong field count", () => {
  assert.throws(() => parseBounty([]), /expected 15/);
});

test("parseBountyList decodes the real ListBounties fixture (65 bounties, Phase 8 probe)", async () => {
  const payload = loadFixture("qeval-listbounties.json") as {
    results: GnoTypedValue[];
  };
  assert.equal(payload.results.length, 1);
  const list = await parseBountyList(payload.results[0]);
  assert.equal(list.length, 65);
  // Creation order: first element is bounty #1, last is bounty #65.
  assert.equal(list[0].id, 1);
  assert.equal(list[0].title, "Phase 8 probe bounty");
  assert.equal(list[0].status, "paid");
  assert.equal(list[64].id, 65);
  assert.equal(list[64].title, "Phase 8 overturn bounty");
  assert.equal(list[64].status, "paid");
});

test("parseBountyList rejects a result with no slice elements", async () => {
  await assert.rejects(() => parseBountyList({}), /no slice elements/);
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

// --- Phase 5: Contribution Passport ----------------------------------------
// The profile fixture is a REAL payload captured from local gnodev v1.8.1
// after the Phase 5 live probe settled bounty #1 to dev A (1 GNOT) and
// dev A had also submitted to bounty #2 — so the parser is asserted
// against the chain's actual wire format, like parseSettlement above.

test("parseDeveloperProfile decodes the real qobject fixture (dev A, 1 settled)", () => {
  const payload = loadFixture("qobject-profile1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const p = parseDeveloperProfile(payload.value.Fields);
  assert.equal(p.address, "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun");
  assert.equal(p.completed, 1);
  assert.equal(p.totalEarnedUgnot, 1_000_000);
  assert.equal(p.submissions, 2);
});

test("parseDeveloperProfile rejects a wrong field count", () => {
  assert.throws(() => parseDeveloperProfile([]), /expected 4/);
});

test("isGnoAddress accepts probe addresses, rejects the rest", () => {
  assert.ok(isGnoAddress("g1pl9e73xddartey27gcm5asqyhfhswu89l44qun"));
  assert.ok(isGnoAddress("g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3"));
  assert.ok(!isGnoAddress("g1short"));
  assert.ok(!isGnoAddress("0xDc8F2AcfF31d63F7E953D6Ad935C59Ea2B3011a9"));
  assert.ok(!isGnoAddress(""));
  assert.ok(!isGnoAddress("g1PL9E73XDDARTEY27GCM5ASQYHFHSWU89L44QUN"));
});

const DEV_A = "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun";
const DEV_B = "g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3";
const OWNER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";

function passportRecords(): {
  profile: DeveloperProfile;
  settlements: Settlement[];
  submissions: Submission[];
  bounties: Bounty[];
} {
  const profile: DeveloperProfile = {
    address: DEV_A,
    completed: 1,
    totalEarnedUgnot: 1_000_000,
    submissions: 2,
  };
  const settlements: Settlement[] = [
    {
      id: 1,
      submissionId: 1,
      bountyId: 1,
      recipient: DEV_A,
      amountUgnot: 1_000_000,
      paidHeight: 23,
    },
  ];
  const submissions: Submission[] = [
    {
      id: 1,
      bountyId: 1,
      developer: DEV_A,
      evidenceHash: "bafyprobehash1",
      evidenceRef: "https://example.invalid/evidence-1",
      status: "approved",
      reason: "meets all acceptance criteria",
      createdHeight: 10,
      decidedHeight: 12,
    },
    {
      id: 2,
      bountyId: 2,
      developer: DEV_B,
      evidenceHash: "bafyprobehash2",
      evidenceRef: "https://example.invalid/evidence-2",
      status: "rejected",
      reason: "does not meet criteria",
      createdHeight: 30,
      decidedHeight: 32,
    },
    {
      id: 3,
      bountyId: 2,
      developer: DEV_A,
      evidenceHash: "bafyprobehash2b",
      evidenceRef: "https://example.invalid/evidence-2b",
      status: "approved",
      reason: "meets all acceptance criteria",
      createdHeight: 34,
      decidedHeight: 36,
    },
  ];
  const bounties: Bounty[] = [
    {
      id: 1,
      owner: OWNER,
      reviewer: OWNER,
      title: "Phase 5 probe bounty",
      description: "Probe: passport from settlement",
      skills: ["Gno"],
      budgetUgnot: 1_000_000,
      deadlineHeight: 2_000_000,
      criteria: "Settled work counts",
      status: "paid",
      fundedUgnot: 0,
      createdHeight: 3,
      fundedHeight: 5,
      openedHeight: 7,
      closedHeight: 0,
    },
    {
      id: 2,
      owner: OWNER,
      reviewer: OWNER,
      title: "Phase 5 probe bounty 2",
      description: "Probe: rejection earns nothing",
      skills: ["Gno"],
      budgetUgnot: 1_000_000,
      deadlineHeight: 2_000_000,
      criteria: "Rejected work does not count",
      status: "approved",
      fundedUgnot: 1_000_000,
      createdHeight: 24,
      fundedHeight: 25,
      openedHeight: 26,
      closedHeight: 0,
    },
  ];
  return { profile, settlements, submissions, bounties };
}

test("buildPassport shows only settled work — rejected and approved-unpaid never appear", () => {
  const { profile, settlements, submissions, bounties } = passportRecords();
  const passport = buildPassport(profile, settlements, submissions, bounties);
  // Exactly one entry: the settled submission #1. The rejected #2 (dev B)
  // and the approved-but-unpaid #3 (dev A) must not appear as reputation.
  assert.equal(passport.entries.length, 1);
  const entry = passport.entries[0];
  assert.equal(entry.settlement.id, 1);
  assert.equal(entry.settlement.amountUgnot, 1_000_000);
  assert.equal(entry.submission?.id, 1);
  assert.equal(entry.submission?.reason, "meets all acceptance criteria");
  assert.equal(entry.submission?.evidenceRef, "https://example.invalid/evidence-1");
  assert.equal(entry.bounty?.id, 1);
  assert.equal(entry.bounty?.title, "Phase 5 probe bounty");
  assert.equal(entry.bounty?.reviewer, OWNER);
  // The entries' total matches the profile's earned total exactly.
  const total = passport.entries.reduce((s, e) => s + e.settlement.amountUgnot, 0);
  assert.equal(total, profile.totalEarnedUgnot);
  assert.equal(passport.entries.length, profile.completed);
  assert.deepEqual(passport.disputedSubmissions, []);
});

test("buildPassport accumulates multiple settlements and lists disputes separately", () => {
  const { settlements, submissions, bounties } = passportRecords();
  const profile2: DeveloperProfile = {
    address: DEV_A,
    completed: 2,
    totalEarnedUgnot: 2_500_000,
    submissions: 3,
  };
  const settlements2: Settlement[] = [
    ...settlements,
    {
      id: 2,
      submissionId: 4,
      bountyId: 2,
      recipient: DEV_A,
      amountUgnot: 1_500_000,
      paidHeight: 40,
    },
  ];
  const submissions2: Submission[] = [
    ...submissions,
    {
      id: 4,
      bountyId: 2,
      developer: DEV_A,
      evidenceHash: "bafyprobehash2c",
      evidenceRef: "https://example.invalid/evidence-2c",
      status: "approved",
      reason: "meets all acceptance criteria",
      createdHeight: 37,
      decidedHeight: 39,
    },
    {
      id: 5,
      bountyId: 1,
      developer: DEV_A,
      evidenceHash: "bafyprobehash1d",
      evidenceRef: "https://example.invalid/evidence-1d",
      status: "disputed",
      reason: "",
      createdHeight: 42,
      decidedHeight: 0,
    },
  ];
  const passport = buildPassport(profile2, settlements2, submissions2, bounties);
  // Newest settlement first; totals match the profile exactly.
  assert.deepEqual(
    passport.entries.map((e) => e.settlement.id),
    [2, 1],
  );
  assert.equal(
    passport.entries.reduce((s, e) => s + e.settlement.amountUgnot, 0),
    2_500_000,
  );
  // The disputed submission is listed as a dispute — never as an entry.
  assert.deepEqual(
    passport.disputedSubmissions.map((s) => s.id),
    [5],
  );
  assert.ok(!passport.entries.some((e) => e.submission?.id === 5));
  // Another developer's settlement never leaks into this passport.
  const other = buildPassport(
    { address: DEV_B, completed: 0, totalEarnedUgnot: 0, submissions: 1 },
    settlements2,
    submissions2,
    bounties,
  );
  assert.equal(other.entries.length, 0);
  assert.deepEqual(other.disputedSubmissions, []);
});

test("parseDispute decodes the real qobject fixtures (dispute #1 upheld, #2 overturned)", () => {
  const payload1 = loadFixture("qobject-dispute1.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const d1 = parseDispute(payload1.value.Fields);
  assert.equal(d1.id, 1);
  assert.equal(d1.submissionId, 2);
  assert.equal(d1.bountyId, 1);
  assert.equal(d1.disputer, DEV_B);
  assert.equal(d1.reason, "my work also met the criteria");
  assert.equal(d1.status, "upheld");
  assert.equal(d1.resolution, "rejection was correct");
  assert.equal(d1.prevBountyStatus, "approved");
  assert.equal(d1.openedHeight, 25);
  assert.equal(d1.resolvedHeight, 27);

  const payload2 = loadFixture("qobject-dispute2.json") as {
    value: { Fields: GnoTypedValue[] };
  };
  const d2 = parseDispute(payload2.value.Fields);
  assert.equal(d2.id, 2);
  assert.equal(d2.submissionId, 4);
  assert.equal(d2.bountyId, 2);
  assert.equal(d2.disputer, DEV_B);
  assert.equal(d2.reason, "the reviewer missed the README I added");
  assert.equal(d2.status, "overturned");
  assert.equal(d2.resolution, "work does meet the criteria after all");
  assert.equal(d2.prevBountyStatus, "submitted");
  assert.equal(d2.openedHeight, 41);
  assert.equal(d2.resolvedHeight, 43);

  const qeval1 = loadFixture("qeval-getdispute1.json") as {
    results: GnoTypedValue[];
  };
  assert.equal(qeval1.results.length, 1);
  assert.equal(
    gnoObjectId(qeval1.results[0]),
    "04819cac0c2f8832583531444fe27e5be03e0c8c:163",
  );
});

test("parseDispute rejects a wrong field count", () => {
  assert.throws(() => parseDispute([]), /expected 10/);
});

test("buildPassport lists dispute history with its decision and outcome", () => {
  const { profile, settlements, submissions, bounties } = passportRecords();
  const disputes: Dispute[] = [
    {
      id: 1,
      submissionId: 2,
      bountyId: 1,
      disputer: DEV_B,
      reason: "my work also met the criteria",
      status: "upheld",
      resolution: "rejection was correct",
      prevBountyStatus: "approved",
      openedHeight: 25,
      resolvedHeight: 27,
    },
    {
      id: 2,
      submissionId: 4,
      bountyId: 2,
      disputer: DEV_B,
      reason: "the reviewer missed the README I added",
      status: "overturned",
      resolution: "work does meet the criteria after all",
      prevBountyStatus: "submitted",
      openedHeight: 41,
      resolvedHeight: 43,
    },
  ];
  const profileB: DeveloperProfile = {
    address: DEV_B,
    completed: 1,
    totalEarnedUgnot: 1_000_000,
    submissions: 2,
  };
  // Submission #4 is dev B's rejected submission that was overturned and
  // then settled; settlement #2 is its payment.
  const submissions2: Submission[] = [
    ...submissions,
    {
      id: 4,
      bountyId: 2,
      developer: DEV_B,
      evidenceHash: "bafyprobehash2d",
      evidenceRef: "https://example.invalid/evidence-2d",
      status: "approved",
      reason: "work does meet the criteria after all",
      createdHeight: 37,
      decidedHeight: 43,
    },
  ];
  const settlements2: Settlement[] = [
    ...settlements,
    {
      id: 2,
      submissionId: 4,
      bountyId: 2,
      recipient: DEV_B,
      amountUgnot: 1_000_000,
      paidHeight: 45,
    },
  ];
  const passport = buildPassport(
    profileB,
    settlements2,
    submissions2,
    bounties,
    disputes,
  );
  // Both disputes belong to dev B, newest first, each joined to its
  // submission and bounty. Disputes never become reputation entries.
  assert.deepEqual(
    passport.disputes.map((d) => d.dispute.id),
    [2, 1],
  );
  assert.equal(passport.disputes[0].dispute.status, "overturned");
  assert.equal(passport.disputes[0].submission?.id, 4);
  assert.equal(passport.disputes[0].bounty?.id, 2);
  assert.equal(passport.disputes[1].dispute.status, "upheld");
  assert.equal(passport.disputes[1].submission?.id, 2);
  assert.equal(passport.disputes[1].bounty?.id, 1);
  assert.equal(passport.entries.length, 1);
  assert.ok(!passport.entries.some((e) => e.submission?.id === 2));
  // Another developer's disputes never leak into this passport.
  const other = buildPassport(
    profile,
    settlements,
    submissions,
    bounties,
    disputes,
  );
  assert.deepEqual(other.disputes, []);
});

test("buildPassport with no disputes keeps an empty dispute history", () => {
  const { profile, settlements, submissions, bounties } = passportRecords();
  const passport = buildPassport(profile, settlements, submissions, bounties);
  assert.deepEqual(passport.disputes, []);
});

// --- RPC error handling -----------------------------------------------------
// The list readers must not present a partial list as complete: only the
// realm's expected "settlement not found" is skipped; every other failure
// (network, RPC, parse) rejects the list. These tests stub fetch at the
// ABCI layer and answer qeval/qobject calls from the real fixtures.

function int64N(n: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigInt64LE(BigInt(n));
  return buf.toString("base64");
}

function countResult(n: number): unknown {
  return {
    results: [
      { T: { "@type": "/gno.PrimitiveType", value: "32" }, N: int64N(n) },
    ],
  };
}

function refResult(objectId: string, typeId: string): unknown {
  return {
    results: [
      {
        T: { "@type": "/gno.RefType", ID: typeId },
        V: { "@type": "/gno.RefValue", ObjectID: objectId, Hash: "00" },
      },
    ],
  };
}

const SETTLEMENT_NOT_FOUND_LOG =
  'log:--= Error =--\nData: vm.panicError{value:"settlement not found", format:"settlement not found"}';

/**
 * Install a fetch stub that answers ABCI queries from a handler. The
 * handler receives the decoded expression (for qeval) or object ID (for
 * qobject) and the query path, and returns the JSON object to encode as
 * the response Data, { __errorLog } for a realm panic, or "throw" for a
 * network failure. Returns a restore function.
 */
function installMockRpc(
  handler: (decoded: string, path: string) => unknown,
): () => void {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/status")) {
      return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
    }
    const path = url.searchParams.get("path") ?? "";
    const dataHex = (url.searchParams.get("data") ?? "").replace(/^0x/, "");
    const decoded = Buffer.from(dataHex, "hex").toString("utf8");
    const out = handler(decoded, path);
    if (out === "throw") throw new Error("mock network failure");
    if (
      typeof out === "object" &&
      out !== null &&
      "__errorLog" in out
    ) {
      return {
        ok: true,
        json: async () => ({
          result: {
            response: {
              ResponseBase: {
                Error: { "@type": "/vm.panicError" },
                Log: (out as { __errorLog: string }).__errorLog,
              },
            },
          },
        }),
      } as unknown as Response;
    }
    const b64 = Buffer.from(JSON.stringify(out)).toString("base64");
    return {
      ok: true,
      json: async () => ({
        result: { response: { ResponseBase: { Data: b64 } } },
      }),
    } as unknown as Response;
  }) as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

function qobjectFields(fixtureName: string): unknown {
  const f = loadFixture(fixtureName) as { value: { Fields: unknown[] } };
  return { value: { Fields: f.value.Fields } };
}

test("isSettlementNotFound matches only the realm's missing-settlement error", () => {
  assert.equal(
    isSettlementNotFound(new GnoQueryError("settlement not found")),
    true,
  );
  assert.equal(
    isSettlementNotFound(
      new GnoQueryError("cannot reach the Gno RPC: mock network failure"),
    ),
    false,
  );
  assert.equal(isSettlementNotFound(new Error("settlement not found")), false);
  assert.equal(isSettlementNotFound(null), false);
});

test("listSettlements skips a missing settlement but rethrows a network failure", async () => {
  const restore = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-settlement1.json");
    if (decoded.includes("GetSettlementCount()")) return countResult(1);
    if (decoded.includes("GetSubmissionCount()")) return countResult(2);
    if (decoded.includes("GetSettlement(1)"))
      return { __errorLog: SETTLEMENT_NOT_FOUND_LOG };
    if (decoded.includes("GetSettlement(2)"))
      return refResult("test-settlement-object", "gno.land/r/bountyrail/bountyrail.Settlement");
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    const list = await listSettlements(
      "https://rpc.test",
      "gno.land/r/test/bountyrail",
    );
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 1);
  } finally {
    restore();
  }

  const restore2 = installMockRpc(() => "throw");
  try {
    await assert.rejects(() =>
      listSettlements("https://rpc.test", "gno.land/r/test/bountyrail"),
    );
  } finally {
    restore2();
  }
});

test("listSubmissions rejects when a submission read fails", async () => {
  const restore = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-submission1.json");
    if (decoded.includes("GetSubmissionCount()")) return countResult(2);
    if (decoded.includes("GetSubmission(1)"))
      return refResult("test-submission-object", "gno.land/r/bountyrail/bountyrail.Submission");
    if (decoded.includes("GetSubmission(2)")) return "throw";
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    await assert.rejects(() =>
      listSubmissions("https://rpc.test", "gno.land/r/test/bountyrail"),
    );
  } finally {
    restore();
  }
});

test("listDisputes rejects when a dispute read fails", async () => {
  const restore = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-dispute1.json");
    if (decoded.includes("GetDisputeCount()")) return countResult(2);
    if (decoded.includes("GetDispute(1)"))
      return refResult("test-dispute-object", "gno.land/r/bountyrail/bountyrail.Dispute");
    if (decoded.includes("GetDispute(2)")) return "throw";
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    await assert.rejects(() =>
      listDisputes("https://rpc.test", "gno.land/r/test/bountyrail"),
    );
  } finally {
    restore();
  }
});

// --- P0 RPC/Data Integrity (§5): typed outcomes, retries, stale guards ----
// A recognized not-found is the realm's expected absence; anything else is
// an outage and must propagate — never render as an empty list or a
// missing record.

const DISPUTE_NOT_FOUND_LOG =
  'log:--= Error =--\nData: vm.panicError{value:"dispute not found", format:"dispute not found"}';

test("isDisputeNotFound matches only the realm's missing-dispute error", () => {
  assert.equal(
    isDisputeNotFound(new GnoQueryError("dispute not found")),
    true,
  );
  assert.equal(
    isDisputeNotFound(new GnoQueryError("settlement not found")),
    false,
  );
  assert.equal(
    isDisputeNotFound(
      new GnoQueryError("cannot reach the Gno RPC: mock network failure"),
    ),
    false,
  );
  assert.equal(isDisputeNotFound(new Error("dispute not found")), false);
  assert.equal(isDisputeNotFound(null), false);
});

test("readOptional separates ok, recognized not-found, and unavailable", async () => {
  assert.deepEqual(
    await readOptional(async () => 42, isSettlementNotFound),
    { status: "ok", value: 42 },
  );
  assert.deepEqual(
    await readOptional(
      async () => {
        throw new GnoQueryError("settlement not found");
      },
      isSettlementNotFound,
    ),
    { status: "not-found" },
  );
  const outcome = await readOptional(
    async () => {
      throw new GnoQueryError("cannot reach the Gno RPC: down");
    },
    isSettlementNotFound,
  );
  assert.equal(outcome.status, "unavailable");
  assert.ok(
    outcome.status === "unavailable" &&
      outcome.error instanceof GnoQueryError &&
      /cannot reach/.test(outcome.error.message),
  );
});

test("getDisputeBySubmission returns null for a recognized not-found, throws otherwise", async () => {
  // The realm's "dispute not found" panic is the normal no-dispute case.
  const restore = installMockRpc((decoded) => {
    if (decoded.includes("GetDisputeBySubmission(9)"))
      return { __errorLog: DISPUTE_NOT_FOUND_LOG };
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    assert.equal(
      await getDisputeBySubmission(
        9,
        "https://rpc.test",
        "gno.land/r/test/bountyrail",
      ),
      null,
    );
  } finally {
    restore();
  }

  // A network failure is NOT "no dispute" — it rejects.
  const restore2 = installMockRpc(() => "throw");
  try {
    await assert.rejects(() =>
      getDisputeBySubmission(9, "https://rpc.test", "gno.land/r/test/bountyrail"),
    );
  } finally {
    restore2();
  }

  // A different realm panic is NOT "no dispute" — it rejects, unretried.
  const restore3 = installMockRpc(() => ({
    __errorLog:
      'log:--= Error =--\nData: vm.panicError{value:"caller is not the bounty owner", format:"caller is not the bounty owner"}',
  }));
  try {
    await assert.rejects(
      () =>
        getDisputeBySubmission(
          9,
          "https://rpc.test",
          "gno.land/r/test/bountyrail",
        ),
      /caller is not the bounty owner/,
    );
  } finally {
    restore3();
  }

  // Success returns the dispute.
  const restore4 = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-dispute1.json");
    if (decoded.includes("GetDisputeBySubmission(2)"))
      return refResult(
        "test-dispute-object",
        "gno.land/r/bountyrail/bountyrail.Dispute",
      );
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    const d = await getDisputeBySubmission(
      2,
      "https://rpc.test",
      "gno.land/r/test/bountyrail",
    );
    assert.equal(d?.id, 1);
    assert.equal(d?.status, "upheld");
  } finally {
    restore4();
  }
});

test("getSettlementOrNull returns null only for a recognized not-found", async () => {
  // Approved but unpaid: the realm's "settlement not found" panic → null.
  const restore = installMockRpc((decoded) => {
    if (decoded.includes("GetSettlement(7)"))
      return { __errorLog: SETTLEMENT_NOT_FOUND_LOG };
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    assert.equal(
      await getSettlementOrNull(7, "https://rpc.test", "gno.land/r/test/bountyrail"),
      null,
    );
  } finally {
    restore();
  }

  // A network failure is NOT "not paid yet" — it rejects.
  const restore2 = installMockRpc(() => "throw");
  try {
    await assert.rejects(() =>
      getSettlementOrNull(7, "https://rpc.test", "gno.land/r/test/bountyrail"),
    );
  } finally {
    restore2();
  }

  // Success returns the settlement.
  const restore3 = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-settlement1.json");
    if (decoded.includes("GetSettlement(1)"))
      return refResult(
        "test-settlement-object",
        "gno.land/r/bountyrail/bountyrail.Settlement",
      );
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    const s = await getSettlementOrNull(
      1,
      "https://rpc.test",
      "gno.land/r/test/bountyrail",
    );
    assert.equal(s?.id, 1);
    assert.equal(s?.amountUgnot, 1_000_000);
  } finally {
    restore3();
  }
});

test("isTransientReadError classifies transport failures only", () => {
  assert.equal(
    isTransientReadError(
      new GnoQueryError("cannot reach the Gno RPC at https://x: fetch failed"),
    ),
    true,
  );
  assert.equal(
    isTransientReadError(
      new GnoQueryError("Gno RPC answered HTTP 500 for vm/qeval_json"),
    ),
    true,
  );
  assert.equal(
    isTransientReadError(new GnoQueryError("Gno RPC error: timed out")),
    true,
  );
  assert.equal(
    isTransientReadError(new GnoQueryError("settlement not found")),
    false,
  );
  assert.equal(
    isTransientReadError(new GnoQueryError("dispute not found")),
    false,
  );
  assert.equal(
    isTransientReadError(new GnoQueryError("bounty not found")),
    false,
  );
  assert.equal(
    isTransientReadError(
      new GnoQueryError("caller is not the bounty owner"),
    ),
    false,
  );
  assert.equal(
    isTransientReadError(
      new GnoQueryError("unexpected Bounty shape: 3 fields, expected 15"),
    ),
    false,
  );
  assert.equal(
    isTransientReadError(new RealmNotDeployedError("gno.land/r/x")),
    false,
  );
  assert.equal(isTransientReadError(new Error("boom")), false);
  assert.equal(isTransientReadError(null), false);
});

test("withReadRetry retries a transient failure then succeeds", async () => {
  let calls = 0;
  const value = await withReadRetry(
    async () => {
      calls += 1;
      if (calls < 3)
        throw new GnoQueryError("cannot reach the Gno RPC: mock network failure");
      return "ok";
    },
    { sleep: async () => {} },
  );
  assert.equal(value, "ok");
  assert.equal(calls, 3);
});

test("withReadRetry never retries a realm panic or a parse error", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withReadRetry(
        async () => {
          calls += 1;
          throw new GnoQueryError("settlement not found");
        },
        { sleep: async () => {} },
      ),
    /settlement not found/,
  );
  assert.equal(calls, 1);

  calls = 0;
  await assert.rejects(
    () =>
      withReadRetry(
        async () => {
          calls += 1;
          throw new GnoQueryError("unexpected Bounty shape: 3 fields, expected 15");
        },
        { sleep: async () => {} },
      ),
    /unexpected Bounty shape/,
  );
  assert.equal(calls, 1);
});

test("withReadRetry stops at maxAttempts", async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      withReadRetry(
        async () => {
          calls += 1;
          throw new GnoQueryError("cannot reach the Gno RPC: down");
        },
        { maxAttempts: 2, sleep: async () => {} },
      ),
    /cannot reach/,
  );
  assert.equal(calls, 2);
});

test("reads retry a transient RPC failure at the ABCI layer, then succeed", async () => {
  let countCalls = 0;
  const restore = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-submission1.json");
    if (decoded.includes("GetSubmissionCount()")) {
      countCalls += 1;
      if (countCalls === 1) return "throw";
      return countResult(1);
    }
    if (decoded.includes("GetSubmission(1)"))
      return refResult(
        "test-submission-object",
        "gno.land/r/bountyrail/bountyrail.Submission",
      );
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    const list = await listSubmissions(
      "https://rpc.test",
      "gno.land/r/test/bountyrail",
    );
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 1);
    assert.equal(countCalls, 2);
  } finally {
    restore();
  }
});

test("listSubmissions rejects when a submission read panics unexpectedly", async () => {
  const restore = installMockRpc((decoded, path) => {
    if (path.includes("qobject")) return qobjectFields("qobject-submission1.json");
    if (decoded.includes("GetSubmissionCount()")) return countResult(2);
    if (decoded.includes("GetSubmission(1)"))
      return refResult(
        "test-submission-object",
        "gno.land/r/bountyrail/bountyrail.Submission",
      );
    if (decoded.includes("GetSubmission(2)"))
      return {
        __errorLog:
          'log:--= Error =--\nData: vm.panicError{value:"submission not found", format:"submission not found"}',
      };
    throw new Error(`unexpected rpc call: ${decoded}`);
  });
  try {
    await assert.rejects(
      () => listSubmissions("https://rpc.test", "gno.land/r/test/bountyrail"),
      /submission not found/,
    );
  } finally {
    restore();
  }
});

test("createLoadEpoch invalidates earlier loads", () => {
  const guard = createLoadEpoch();
  const first = guard.next();
  assert.equal(guard.isCurrent(first), true);
  const second = guard.next();
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), true);
  // An epoch that was never issued is never current.
  assert.equal(guard.isCurrent(999), false);
});

test("pollUntil resolves as soon as the check passes", async () => {
  let calls = 0;
  const value = await pollUntil(
    async () => {
      calls += 1;
      return calls;
    },
    (n) => n >= 3,
    { timeoutMs: 5_000, intervalMs: 5 },
  );
  assert.equal(value, 3);
  assert.equal(calls, 3);
});

test("pollUntil throws on timeout instead of returning stale data", async () => {
  await assert.rejects(
    () =>
      pollUntil(async () => "stale", () => false, {
        timeoutMs: 30,
        intervalMs: 5,
      }),
    (err: unknown) =>
      err instanceof GnoQueryError &&
      /has not recorded the change yet/.test(err.message),
  );
});

test("actionLanded returns true when the expected state appears", async () => {
  let calls = 0;
  const landed = await actionLanded(
    async () => {
      calls += 1;
      return calls;
    },
    (n) => n >= 2,
    { timeoutMs: 5_000, intervalMs: 5 },
  );
  assert.equal(landed, true);
  assert.equal(calls, 2);
});

test("actionLanded returns false when the expected state never appears", async () => {
  const landed = await actionLanded(async () => "stale", () => false, {
    timeoutMs: 30,
    intervalMs: 5,
  });
  assert.equal(landed, false);
});

test("actionLanded returns false when the read itself fails", async () => {
  const landed = await actionLanded(
    async () => {
      throw new Error("RPC down");
    },
    () => true,
    { timeoutMs: 30, intervalMs: 5 },
  );
  assert.equal(landed, false);
});
