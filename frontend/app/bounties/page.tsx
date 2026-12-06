// Bounty marketplace — reads live realm state (no mocked bounties).
// Data comes from the realm at REALM_PATH via the Gno RPC; if the realm is
// not deployed on the connected chain yet, the page says so instead of
// showing sample data as real.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import PhaseNotice from "../components/PhaseNotice";
import { GNO_CHAIN_ID, GNO_RPC_URL, REALM_PATH, realmWebUrl } from "../../src/lib/config";
import {
  RealmNotDeployedError,
  dateFromDeadlineHeight,
  estimateBlockTimeSeconds,
  formatGnot,
  getChainInfo,
  listBounties,
  type Bounty,
} from "../../src/lib/gno";
import { useChainRefresh } from "../../src/lib/chainRefresh";

const STATUS_LABELS = [
  "all",
  "draft",
  "funded",
  "open",
  "submitted",
  "approved",
  "paid",
  "closed",
  "disputed",
] as const;

function statusBadge(status: Bounty["status"]) {
  const colors: Record<Bounty["status"], string> = {
    draft: "bg-zinc-500/15 text-zinc-300",
    funded: "bg-sky-500/15 text-sky-400",
    open: "bg-emerald-500/15 text-emerald-400",
    submitted: "bg-amber-500/15 text-amber-400",
    approved: "bg-teal-500/15 text-teal-300",
    paid: "bg-green-500/15 text-green-300",
    closed: "bg-zinc-600/20 text-zinc-400",
    disputed: "bg-red-500/15 text-red-400",
  };
  return colors[status] ?? colors.draft;
}

export default function BountiesPage() {
  const [bounties, setBounties] = useState<Bounty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState(false);
  const [chainHeight, setChainHeight] = useState<number | null>(null);
  const [blockTime, setBlockTime] = useState(3.4);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<string>("all");

  const load = useCallback(async () => {
    setError(null);
    setNotDeployed(false);
    try {
      const [list, info, bt] = await Promise.all([
        listBounties(),
        getChainInfo().catch(() => null),
        estimateBlockTimeSeconds(),
      ]);
      setBounties(list);
      setBlockTime(bt);
      if (info) setChainHeight(info.height);
    } catch (err) {
      if (err instanceof RealmNotDeployedError) {
        setNotDeployed(true);
        setBounties([]);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, []);

  // Re-read whenever any on-chain change is announced, so the list shows
  // a newly created / funded / opened bounty without a manual refresh.
  const refreshToken = useChainRefresh();

  useEffect(() => {
    // Schedule the fetch as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(() => void load());
  }, [load, refreshToken]);

  const filtered = useMemo(() => {
    if (!bounties) return [];
    const q = query.trim().toLowerCase();
    return bounties.filter((b) => {
      if (status !== "all" && b.status !== status) return false;
      if (!q) return true;
      return (
        b.title.toLowerCase().includes(q) ||
        b.description.toLowerCase().includes(q) ||
        b.skills.some((s) => s.toLowerCase().includes(q))
      );
    });
  }, [bounties, query, status]);

  const deadlineLabel = (b: Bounty) => {
    if (chainHeight === null) return `block ${b.deadlineHeight}`;
    const d = dateFromDeadlineHeight(b.deadlineHeight, chainHeight, blockTime);
    return `${d.toLocaleDateString()} · block ${b.deadlineHeight}`;
  };

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Bounty marketplace</h1>
          <p className="mt-1 text-zinc-400">
            Discover funded tasks, filter by skill, reward and status.
          </p>
        </div>
        <Link
          href="/bounties/new"
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-emerald-950 hover:bg-emerald-400"
        >
          + Create bounty
        </Link>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search bounties…"
          className="min-w-56 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none placeholder:text-zinc-500 focus:border-emerald-500"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm"
        >
          {STATUS_LABELS.map((s) => (
            <option key={s} value={s}>
              {s === "all" ? "All statuses" : s[0].toUpperCase() + s.slice(1)}
            </option>
          ))}
        </select>
      </div>

      {notDeployed && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          The BountyRail realm is not deployed at{" "}
          <code className="font-mono">{REALM_PATH}</code> on {GNO_CHAIN_ID}{" "}
          yet, so there are no on-chain bounties to show. The realm runs
          locally under gnodev for development; testnet deployment lands in
          Phase 9 once the deployer wallet is ready.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not read the realm: {error}{" "}
          <button onClick={() => void load()} className="underline">
            Retry
          </button>
        </div>
      )}

      {bounties === null && !error && !notDeployed && (
        <div className="grid gap-4 md:grid-cols-2">
          {[0, 1].map((i) => (
            <div
              key={i}
              className="animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="h-5 w-3/4 rounded bg-zinc-800" />
              <div className="mt-3 h-4 w-1/2 rounded bg-zinc-800" />
              <div className="mt-4 h-4 w-1/4 rounded bg-zinc-800" />
            </div>
          ))}
        </div>
      )}

      {bounties !== null && bounties.length === 0 && !notDeployed && (
        <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
          No bounties on-chain yet.{" "}
          <Link href="/bounties/new" className="text-emerald-400 underline">
            Create the first one
          </Link>
          .
        </div>
      )}

      {filtered.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          {filtered.map((b) => (
            <article
              key={b.id}
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-semibold leading-snug">{b.title}</h2>
                <span
                  className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusBadge(b.status)}`}
                >
                  {b.status}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-sm text-zinc-400">
                {b.description}
              </p>
              <p className="mt-1 text-sm text-zinc-500">
                #{b.id} · deadline {deadlineLabel(b)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {b.skills.map((s) => (
                  <span
                    key={s}
                    className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
                  >
                    {s}
                  </span>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between">
                <span className="font-bold text-emerald-400">
                  {formatGnot(b.budgetUgnot)} GNOT
                </span>
                <Link
                  href={`/bounties/${b.id}`}
                  className="text-sm font-medium text-emerald-400 underline"
                >
                  View details →
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {bounties !== null && bounties.length > 0 && filtered.length === 0 && (
        <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
          No bounties match these filters.
        </div>
      )}

      <p className="text-xs text-zinc-500">
        Live realm state ·{" "}
        <a
          href={realmWebUrl()}
          target="_blank"
          rel="noreferrer"
          className="font-mono text-emerald-400 underline"
        >
          {REALM_PATH}
        </a>{" "}
        · RPC {new URL(GNO_RPC_URL).host}
        {chainHeight !== null ? ` · height ${chainHeight}` : ""}
      </p>

      <PhaseNotice text="The marketplace reads live realm state. Funding, submissions, review and disputes are all live — bounties created here start as Draft until funding opens them for work." />
    </div>
  );
}
