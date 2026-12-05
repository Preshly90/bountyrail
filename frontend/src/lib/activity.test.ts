// Unit tests for the activity feed builder (src/lib/activity.ts).
// Pure aggregation over realm-shaped records — no network, no dates
// invented: dated events carry the heights the realm records, and
// status-derived events are undated by design.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildActivity } from "./activity";
import type { Bounty, Dispute, Settlement, Submission } from "./gno";

const OWNER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const DEV = "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun";

function bounty(over: Partial<Bounty>): Bounty {
  return {
    id: 1,
    owner: OWNER,
    reviewer: OWNER,
    title: "Fix the realm README",
    description: "Update the realm README",
    skills: ["Gno"],
    budgetUgnot: 1_000_000,
    deadlineHeight: 100_000,
    criteria: "README lists the phase",
    status: "open",
    fundedUgnot: 1_000_000,
    createdHeight: 10,
    ...over,
  };
}

function submission(over: Partial<Submission>): Submission {
  return {
    id: 1,
    bountyId: 1,
    developer: DEV,
    evidenceHash: "bafyexample",
    evidenceRef: "https://example.com/pr/1",
    status: "pending",
    reason: "",
    createdHeight: 12,
    decidedHeight: 0,
    ...over,
  };
}

test("bounty creation and submission carry their recorded heights", () => {
  const events = buildActivity([bounty({})], [submission({})], [], []);
  const created = events.find((e) => e.kind === "bounty_created");
  assert.equal(created?.height, 10);
  assert.match(created?.summary ?? "", /Fix the realm README/);
  const sub = events.find((e) => e.kind === "submission");
  assert.equal(sub?.height, 12);
  assert.equal(sub?.submissionId, 1);
});

test("funded and open bounties appear as undated status-derived events", () => {
  const events = buildActivity(
    [bounty({ status: "funded" }), bounty({ id: 2, status: "open" })],
    [],
    [],
    [],
  );
  const funded = events.find((e) => e.kind === "bounty_funded");
  assert.equal(funded?.height, null);
  assert.match(funded?.summary ?? "", /escrow/);
  const opened = events.find((e) => e.kind === "bounty_opened");
  assert.equal(opened?.height, null);
  // Draft bounties get no status-derived event — only creation.
  const drafts = buildActivity([bounty({ status: "draft" })], [], [], []);
  assert.equal(drafts.some((e) => e.kind === "bounty_funded"), false);
  assert.equal(drafts.some((e) => e.kind === "bounty_opened"), false);
});

test("approval, rejection and settlement events use decided/paid heights", () => {
  const events = buildActivity(
    [bounty({ status: "paid" })],
    [
      submission({ status: "approved", reason: "meets criteria", decidedHeight: 20 }),
      submission({ id: 2, status: "rejected", reason: "incomplete", decidedHeight: 18 }),
    ],
    [
      {
        id: 1,
        submissionId: 1,
        bountyId: 1,
        recipient: DEV,
        amountUgnot: 1_000_000,
        paidHeight: 22,
      } satisfies Settlement,
    ],
    [],
  );
  assert.equal(events.find((e) => e.kind === "approval")?.height, 20);
  assert.match(events.find((e) => e.kind === "approval")?.summary ?? "", /meets criteria/);
  assert.equal(events.find((e) => e.kind === "rejection")?.height, 18);
  const settled = events.find((e) => e.kind === "settlement");
  assert.equal(settled?.height, 22);
  assert.match(settled?.summary ?? "", /1 GNOT/);
  // Newest dated event first.
  assert.equal(events[0].kind, "settlement");
  assert.equal(events[1].kind, "approval");
});

test("disputes produce an opened event and, once resolved, a resolved event", () => {
  const dispute: Dispute = {
    id: 1,
    submissionId: 2,
    bountyId: 1,
    disputer: DEV,
    reason: "my work also met the criteria",
    status: "overturned",
    resolution: "work does meet the criteria",
    prevBountyStatus: "submitted",
    openedHeight: 24,
    resolvedHeight: 26,
  };
  const events = buildActivity([bounty({})], [], [], [dispute]);
  const opened = events.find((e) => e.kind === "dispute_opened");
  assert.equal(opened?.height, 24);
  assert.match(opened?.summary ?? "", /my work also met/);
  const resolved = events.find((e) => e.kind === "dispute_resolved");
  assert.equal(resolved?.height, 26);
  assert.match(resolved?.summary ?? "", /overturned/);
  // An open dispute has no resolved event.
  const openOnly = buildActivity(
    [bounty({})],
    [],
    [],
    [{ ...dispute, status: "open", resolution: "", resolvedHeight: 0 }],
  );
  assert.equal(openOnly.some((e) => e.kind === "dispute_resolved"), false);
});

test("empty realm builds an empty feed", () => {
  assert.deepEqual(buildActivity([], [], [], []), []);
});
