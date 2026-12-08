// Filter bar (§7): search + status filter + sort, with the active
// filters shown as removable chips and a one-click Clear. Client-side
// only — it filters the list the page already loaded.
"use client";

import {
  BOUNTY_SORTS,
  activeFilterLabels,
  hasActiveFilters,
  type BountyFilters,
  type BountySort,
} from "../lib/bountyFilters";
import type { BountyStatus } from "../lib/gno";

export const BOUNTY_STATUS_OPTIONS: { value: BountyStatus | "all"; label: string }[] = [
  { value: "all", label: "All statuses" },
  { value: "draft", label: "Draft" },
  { value: "funded", label: "Funded" },
  { value: "open", label: "Open" },
  { value: "submitted", label: "Submitted" },
  { value: "approved", label: "Approved" },
  { value: "paid", label: "Paid" },
  { value: "closed", label: "Closed" },
  { value: "disputed", label: "Disputed" },
];

export function FilterBar({
  filters,
  onChange,
  resultCount,
  totalCount,
}: {
  filters: BountyFilters;
  onChange: (next: BountyFilters) => void;
  /** How many bounties the current filters leave (null while loading). */
  resultCount: number | null;
  totalCount: number | null;
}) {
  const active = hasActiveFilters(filters);
  const labels = activeFilterLabels(filters);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <label className="min-w-56 flex-1">
          <span className="sr-only">Search bounties</span>
          <input
            value={filters.query}
            onChange={(e) => onChange({ ...filters, query: e.target.value })}
            placeholder="Search bounties…"
            type="search"
            className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm outline-none placeholder:text-faint focus:border-accent-strong"
          />
        </label>
        <label>
          <span className="sr-only">Filter by status</span>
          <select
            value={filters.status}
            onChange={(e) =>
              onChange({
                ...filters,
                status: e.target.value as BountyStatus | "all",
              })
            }
            className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm sm:w-auto"
          >
            {BOUNTY_STATUS_OPTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">Sort bounties</span>
          <select
            value={filters.sort}
            onChange={(e) =>
              onChange({ ...filters, sort: e.target.value as BountySort })
            }
            className="min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 py-2 text-sm sm:w-auto"
          >
            {BOUNTY_SORTS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {resultCount !== null && totalCount !== null && (
          <p className="text-sm text-muted" aria-live="polite">
            {active
              ? `Showing ${resultCount} of ${totalCount} bounties`
              : `${totalCount} ${totalCount === 1 ? "bounty" : "bounties"}`}
          </p>
        )}
        {labels.map((label) => (
          <span
            key={label}
            className="inline-flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent-strong"
          >
            {label}
          </span>
        ))}
        {active && (
          <button
            type="button"
            onClick={() =>
              onChange({ query: "", status: "all", sort: "newest" })
            }
            className="min-h-11 rounded-full border border-line-strong px-3 py-1 text-xs font-medium text-zinc-200 hover:bg-surface-raised"
          >
            Clear all filters ✕
          </button>
        )}
      </div>
    </div>
  );
}
