// Unit tests for the lifecycle derivation (src/lib/lifecycle.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lifecycleSteps } from "./lifecycle";
import type { Bounty, Settlement, Submission } from "./gno";

function bounty(over: Partial<Bounty> & { id: number }): Bounty {
  return {
    owner: "g1owner000000000000000000000000000000000",
    reviewer: "g1reviewer000000000000000000000000000000",
    title: `Bounty ${over.id}`,
    description: "A task",
    skills: ["gno"],
    budgetUgnot: 5_000_000,
    deadlineHeight: 500,
    criteria: "Done",
    status: "open",
    fundedUgnot: 5_000_000,
    createdHeight: 10,
    fundedHeight: 20,
    openedHeight: 30,
    closedHeight: 0,
    ...over,
  };
}

function submission(over: Partial<Submission> & { id: number }): Submission {
  return {
    bountyId: 1,
    developer: "g1dev00000000000000000000000000000000000",
    evidenceHash: "",
    evidenceRef: "https://example.invalid/work",
    status: "pending",
    reason: "",
    createdHeight: 40,
    decidedHeight: 0,
    ...over,
  };
}

function settlement(over: Partial<Settlement> & { id: number }): Settlement {
  return {
    submissionId: 1,
    bountyId: 1,
    recipient: "g1dev00000000000000000000000000000000000",
    amountUgnot: 5_000_000,
    paidHeight: 60,
    ...over,
  };
}

test("lifecycle: a funded, open bounty is current at review", () => {
  const steps = lifecycleSteps(bounty({ id: 1 }), [], []);
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  assert.equal(byKey.created.state, "done");
  assert.equal(byKey.funded.state, "done");
  assert.equal(byKey.opened.state, "done");
  assert.equal(byKey.reviewed.state, "current");
  assert.equal(byKey.paid.state, "upcoming");
  assert.equal(steps.length, 5);
});

test("lifecycle: a draft is current at funding", () => {
  const steps = lifecycleSteps(
    bounty({ id: 1, status: "draft", fundedHeight: 0, openedHeight: 0 }),
    [],
    [],
  );
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  assert.equal(byKey.created.state, "done");
  assert.equal(byKey.funded.state, "current");
  assert.equal(byKey.opened.state, "upcoming");
});

test("lifecycle: a paid bounty is fully done", () => {
  const steps = lifecycleSteps(
    bounty({ id: 1, status: "paid" }),
    [submission({ id: 1, status: "approved", decidedHeight: 50 })],
    [settlement({ id: 1 })],
  );
  assert.ok(steps.every((s) => s.state === "done"));
  assert.equal(steps.length, 5);
});

test("lifecycle: a disputed bounty blocks the path and adds a dispute step", () => {
  const steps = lifecycleSteps(
    bounty({ id: 1, status: "disputed" }),
    [submission({ id: 1, status: "disputed", decidedHeight: 50 })],
    [],
  );
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  assert.equal(byKey.reviewed.state, "done");
  assert.equal(byKey.paid.state, "blocked");
  assert.equal(byKey.disputed.state, "blocked");
  assert.equal(steps.length, 6);
});

test("lifecycle: a closed bounty ends the path with a closed step", () => {
  const steps = lifecycleSteps(
    bounty({ id: 1, status: "closed", closedHeight: 70 }),
    [],
    [],
  );
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  assert.equal(byKey.closed.state, "done");
  assert.match(byKey.closed.detail, /block 70/);
  assert.equal(byKey.reviewed.state, "upcoming");
  assert.equal(steps.length, 6);
});

test("lifecycle: step details cite real block heights, never invented ones", () => {
  const steps = lifecycleSteps(bounty({ id: 1 }), [], []);
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  assert.match(byKey.funded.detail, /block 20/);
  assert.match(byKey.opened.detail, /block 30/);
});
