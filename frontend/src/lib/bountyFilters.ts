// Client-side bounty discovery helpers (blueprint §7): search, status
// filter and sort over the already-loaded realm list. Pure — no fetches,
// no invented data — so the marketplace page stays a thin view over them.
import type { Bounty, BountyStatus } from "./gno";

export type BountySort = "newest" | "deadline" | "reward";

export const BOUNTY_SORTS: { value: BountySort; label: string }[] = [
  { value: "newest", label: "Newest first" },
  { value: "deadline", label: "Deadline (soonest first)" },
  { value: "reward", label: "Reward (highest first)" },
];

export interface BountyFilters {
  query: string;
  status: BountyStatus | "all";
  sort: BountySort;
}

export const DEFAULT_BOUNTY_FILTERS: BountyFilters = {
  query: "",
  status: "all",
  sort: "newest",
};

/** True when any filter differs from the defaults (drives the Clear action). */
export function hasActiveFilters(filters: BountyFilters): boolean {
  return (
    filters.query.trim() !== "" ||
    filters.status !== "all" ||
    filters.sort !== "newest"
  );
}

/** Human-readable chips for the active filters, e.g. `Status: open`. */
export function activeFilterLabels(filters: BountyFilters): string[] {
  const labels: string[] = [];
  const q = filters.query.trim();
  if (q) labels.push(`Search: “${q}”`);
  if (filters.status !== "all") labels.push(`Status: ${filters.status}`);
  if (filters.sort !== "newest") {
    const found = BOUNTY_SORTS.find((s) => s.value === filters.sort);
    labels.push(`Sort: ${found ? found.label : filters.sort}`);
  }
  return labels;
}

/** Filter by status + free-text query (title, description, skills). */
export function filterBounties(
  bounties: Bounty[],
  filters: Pick<BountyFilters, "query" | "status">,
): Bounty[] {
  const q = filters.query.trim().toLowerCase();
  return bounties.filter((b) => {
    if (filters.status !== "all" && b.status !== filters.status) return false;
    if (!q) return true;
    return (
      b.title.toLowerCase().includes(q) ||
      b.description.toLowerCase().includes(q) ||
      b.skills.some((s) => s.toLowerCase().includes(q))
    );
  });
}

/**
 * Sort the filtered list. "newest" is the realm's own order (highest id
 * first); "deadline" is the soonest block-height deadline first;
 * "reward" is the highest budget first. Ties fall back to id, newest
 * first, so the order is deterministic.
 */
export function sortBounties(bounties: Bounty[], sort: BountySort): Bounty[] {
  const copy = [...bounties];
  switch (sort) {
    case "deadline":
      return copy.sort(
        (a, b) =>
          a.deadlineHeight - b.deadlineHeight || b.id - a.id,
      );
    case "reward":
      return copy.sort(
        (a, b) => b.budgetUgnot - a.budgetUgnot || b.id - a.id,
      );
    case "newest":
    default:
      return copy.sort((a, b) => b.id - a.id);
  }
}

/** Filter then sort — the marketplace list's single entry point. */
export function applyBountyFilters(
  bounties: Bounty[],
  filters: BountyFilters,
): Bounty[] {
  return sortBounties(filterBounties(bounties, filters), filters.sort);
}
