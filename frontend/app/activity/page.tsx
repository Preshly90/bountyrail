// Activity feed — every event in the marketplace, newest first, read
// from the realm through /api/activity. The feed is a read model only:
// bounties, submissions, settlements and disputes on-chain are the
// authority, and this page re-reads them on every visit (plus Refresh).
// Events carry the block height the realm records for them (Phase 8
// records transition heights on the Bounty, so funding, opening and
// closing are dated like everything else).
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { ActivityEvent } from "../../src/lib/activity";
import { useChainRefresh } from "../../src/lib/chainRefresh";

const KIND_LABELS: Record<ActivityEvent["kind"], string> = {
  bounty_created: "Bounty created",
  bounty_funded: "Bounty funded",
  bounty_opened: "Bounty opened",
  bounty_closed: "Bounty closed",
  submission: "Submission",
  approval: "Approved",
  rejection: "Rejected",
  settlement: "Reward released",
  dispute_opened: "Dispute opened",
  dispute_resolved: "Dispute resolved",
};

interface FeedResponse {
  generatedAt: string;
  chainHeight: number | null;
  total: number;
  events: ActivityEvent[];
}

export default function ActivityPage() {
  const [feed, setFeed] = useState<FeedResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setRefreshing(true);
    try {
      const res = await fetch("/api/activity?limit=100", {
        cache: "no-store",
      });
      const json = (await res.json()) as FeedResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? `Activity API: HTTP ${res.status}`);
      setFeed(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Re-read whenever any on-chain change is announced, so the activity
  // feed gains the new event without a manual refresh.
  const refreshToken = useChainRefresh();

  useEffect(() => {
    // Schedule the fetch as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(() => void load());
  }, [load, refreshToken]);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-3xl font-bold">Activity</h1>
          <p className="mt-1 text-zinc-400">
            Everything happening on BountyRail — bounties, submissions,
            decisions, settlements and disputes, newest first.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={refreshing}
          className="rounded-lg border border-zinc-700 px-3 py-1.5 text-sm hover:bg-zinc-800 disabled:opacity-60"
        >
          {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not load activity: {error}{" "}
          <button onClick={() => void load()} className="underline">
            Retry
          </button>
        </div>
      ) : feed === null ? (
        <p className="animate-pulse text-sm text-zinc-500">Loading…</p>
      ) : feed.events.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
          No activity yet —{" "}
          <Link href="/bounties/new" className="text-emerald-400 underline">
            create the first bounty
          </Link>
          .
        </div>
      ) : (
        <>
          <p className="text-xs text-zinc-500">
            {feed.total} event{feed.total === 1 ? "" : "s"}
            {feed.chainHeight !== null
              ? ` · chain height ${feed.chainHeight}`
              : ""}
            {` · read ${new Date(feed.generatedAt).toLocaleTimeString()}`}
          </p>
          <ul className="flex flex-col gap-2">
            {feed.events.map((e, i) => (
              <li
                key={`${e.kind}-${e.bountyId}-${e.submissionId ?? ""}-${e.height ?? "undated"}-${i}`}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-zinc-800 bg-zinc-900/60 px-4 py-3 text-sm"
              >
                <span className="rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2 py-0.5 text-xs font-medium text-emerald-300">
                  {KIND_LABELS[e.kind]}
                </span>
                <span className="flex-1">{e.summary}</span>
                <span className="text-xs text-zinc-500">
                  {e.height !== null
                    ? `block ${e.height}`
                    : "undated — current status"}
                </span>
                <Link
                  href={`/bounties/${e.bountyId}`}
                  className="text-xs text-emerald-400 underline"
                >
                  bounty #{e.bountyId}
                </Link>
              </li>
            ))}
          </ul>
          <p className="text-xs text-zinc-500">
            This feed is a read model over realm state — it never decides
            ownership, escrow or settlement. Funded and opened entries are
            undated because the realm records no height for those transitions.
          </p>
        </>
      )}
    </div>
  );
}
