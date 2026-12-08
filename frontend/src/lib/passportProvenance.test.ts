// Unit tests for Passport provenance labelling (src/lib/passportProvenance.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildVerificationSummary,
  provenanceOf,
  PROVENANCE_LABELS,
} from "./passportProvenance";
import type { Passport } from "./gno";

const ADDR = "g1dev00000000000000000000000000000000000";

function passport(over: Partial<Passport> = {}): Passport {
  return {
    profile: {
      address: ADDR,
      completed: 2,
      totalEarnedUgnot: 8_000_000,
      submissions: 3,
    },
    entries: [
      {
        settlement: {
          id: 1,
          submissionId: 1,
          bountyId: 1,
          recipient: ADDR,
          amountUgnot: 5_000_000,
          paidHeight: 60,
        },
        submission: null,
        bounty: null,
      },
      {
        settlement: {
          id: 2,
          submissionId: 2,
          bountyId: 2,
          recipient: ADDR,
          amountUgnot: 3_000_000,
          paidHeight: 80,
        },
        submission: null,
        bounty: null,
      },
    ],
    disputedSubmissions: [],
    disputes: [
      {
        dispute: {
          id: 1,
          submissionId: 3,
          bountyId: 3,
          disputer: ADDR,
          reason: "The rejection was wrong",
          status: "overturned",
          resolution: "Approved on review",
          prevBountyStatus: "submitted",
          openedHeight: 70,
          resolvedHeight: 75,
        },
        submission: null,
        bounty: null,
      },
    ],
    ...over,
  };
}

test("provenance: realm-derived fields are verified, typed fields are user-provided", () => {
  assert.equal(provenanceOf("completed"), "verified");
  assert.equal(provenanceOf("totalEarned"), "verified");
  assert.equal(provenanceOf("settlementAmount"), "verified");
  assert.equal(provenanceOf("settlementBlock"), "verified");
  assert.equal(provenanceOf("disputeDecision"), "verified");
  assert.equal(provenanceOf("bountyTitle"), "user-provided");
  assert.equal(provenanceOf("reviewerReason"), "user-provided");
  assert.equal(provenanceOf("evidenceLink"), "user-provided");
  assert.equal(provenanceOf("disputeReason"), "user-provided");
});

test("provenance: labels are distinct and say what they mean", () => {
  assert.notEqual(PROVENANCE_LABELS.verified, PROVENANCE_LABELS["user-provided"]);
  assert.match(PROVENANCE_LABELS.verified, /on-chain/);
  assert.match(PROVENANCE_LABELS["user-provided"], /User-provided/);
});

test("verification summary: counts and totals come only from settlements", () => {
  const summary = buildVerificationSummary(passport());
  assert.equal(summary.settlementCount, 2);
  assert.equal(summary.totalEarnedUgnot, 8_000_000);
  assert.deepEqual(summary.settlementRefs, [
    { id: 1, paidHeight: 60, amountUgnot: 5_000_000 },
    { id: 2, paidHeight: 80, amountUgnot: 3_000_000 },
  ]);
  assert.deepEqual(summary.disputes, {
    total: 1,
    open: 0,
    overturned: 1,
    upheld: 0,
  });
  assert.equal(summary.profileAgrees, true);
});

test("verification summary: profile disagreement is detected, not hidden", () => {
  const summary = buildVerificationSummary(
    passport({
      profile: {
        address: ADDR,
        completed: 3,
        totalEarnedUgnot: 9_000_000,
        submissions: 3,
      },
    }),
  );
  assert.equal(summary.profileAgrees, false);
  // The settlement list is still the authoritative count.
  assert.equal(summary.settlementCount, 2);
});

test("verification summary: an empty passport summarises to zeros", () => {
  const summary = buildVerificationSummary(
    passport({ entries: [], disputes: [] }),
  );
  assert.equal(summary.settlementCount, 0);
  assert.equal(summary.totalEarnedUgnot, 0);
  assert.deepEqual(summary.disputes, {
    total: 0,
    open: 0,
    overturned: 0,
    upheld: 0,
  });
});
