// Unit tests for the bounty discovery helpers (src/lib/bountyFilters.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  activeFilterLabels,
  applyBountyFilters,
  DEFAULT_BOUNTY_FILTERS,
  filterBounties,
  hasActiveFilters,
  sortBounties,
  type BountyFilters,
} from "./bountyFilters";
import type { Bounty } from "./gno";

function bounty(over: Partial<Bounty> & { id: number }): Bounty {
  return {
    owner: "g1owner000000000000000000000000000000000",
    reviewer: "g1reviewer000000000000000000000000000000",
    title: `Bounty ${over.id}`,
    description: "A task",
    skills: ["gno"],
    budgetUgnot: 1_000_000,
    deadlineHeight: 100,
    criteria: "Done when done",
    status: "open",
    fundedUgnot: 1_000_000,
    createdHeight: 1,
    fundedHeight: 2,
    openedHeight: 3,
    closedHeight: 0,
    ...over,
  };
}

const LIST: Bounty[] = [
  bounty({
    id: 1,
    title: "Fix the escrow release",
    description: "Release must pay exactly once",
    skills: ["gno", "escrow"],
    budgetUgnot: 5_000_000,
    deadlineHeight: 500,
    status: "open",
  }),
  bounty({
    id: 2,
    title: "Write docs",
    description: "Document the review flow",
    skills: ["writing"],
    budgetUgnot: 2_000_000,
    deadlineHeight: 200,
    status: "funded",
  }),
  bounty({
    id: 3,
    title: "Audit the realm",
    description: "Find escrow edge cases",
    skills: ["gno", "security"],
    budgetUgnot: 10_000_000,
    deadlineHeight: 900,
    status: "paid",
  }),
];

test("filterBounties: status filter keeps only that status", () => {
  assert.deepEqual(
    filterBounties(LIST, { query: "", status: "funded" }).map((b) => b.id),
    [2],
  );
  assert.equal(filterBounties(LIST, { query: "", status: "all" }).length, 3);
});

test("filterBounties: query matches title, description and skills", () => {
  assert.deepEqual(
    filterBounties(LIST, { query: "escrow", status: "all" }).map((b) => b.id),
    [1, 3],
  );
  assert.deepEqual(
    filterBounties(LIST, { query: "WRITING", status: "all" }).map(
      (b) => b.id,
    ),
    [2],
  );
  assert.deepEqual(
    filterBounties(LIST, { query: "  ", status: "all" }).map((b) => b.id),
    [1, 2, 3],
  );
});

test("sortBounties: newest is highest id first", () => {
  assert.deepEqual(
    sortBounties(LIST, "newest").map((b) => b.id),
    [3, 2, 1],
  );
});

test("sortBounties: deadline is soonest block first", () => {
  assert.deepEqual(
    sortBounties(LIST, "deadline").map((b) => b.id),
    [2, 1, 3],
  );
});

test("sortBounties: reward is highest budget first", () => {
  assert.deepEqual(
    sortBounties(LIST, "reward").map((b) => b.id),
    [3, 1, 2],
  );
});

test("applyBountyFilters: filter then sort, in one pass", () => {
  const filters: BountyFilters = {
    query: "gno",
    status: "all",
    sort: "reward",
  };
  assert.deepEqual(
    applyBountyFilters(LIST, filters).map((b) => b.id),
    [3, 1],
  );
});

test("hasActiveFilters / activeFilterLabels describe the active set", () => {
  assert.equal(hasActiveFilters(DEFAULT_BOUNTY_FILTERS), false);
  assert.deepEqual(activeFilterLabels(DEFAULT_BOUNTY_FILTERS), []);
  const filters: BountyFilters = {
    query: "escrow",
    status: "open",
    sort: "reward",
  };
  assert.equal(hasActiveFilters(filters), true);
  assert.deepEqual(activeFilterLabels(filters), [
    "Search: “escrow”",
    "Status: open",
    "Sort: Reward (highest first)",
  ]);
});
