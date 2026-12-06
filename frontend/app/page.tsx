// Landing page. The featured bounties are real realm reads — the newest
// open, then funded, bounties — with honest loading / empty / not-deployed
// states. The Passport link goes to the connected wallet's own Passport,
// or to the dashboard when no wallet is connected.
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useWallet } from "../src/components/WalletProvider";
import {
  RealmNotDeployedError,
  formatGnot,
  listBounties,
  type Bounty,
} from "../src/lib/gno";
import { useChainRefresh } from "../src/lib/chainRefresh";

const STEPS = [
  {
    n: "1",
    title: "Fund a task",
    body: "A project owner publishes a bounty with a budget, deadline and clear acceptance criteria — and funds it on-chain.",
  },
  {
    n: "2",
    title: "Submit verifiable work",
    body: "Developers submit work with an evidence reference or content hash recorded on the realm.",
  },
  {
    n: "3",
    title: "Reviewer approves",
    body: "An authorized reviewer approves or rejects with a reason. Only approval unlocks payment.",
  },
  {
    n: "4",
    title: "Paid exactly once",
    body: "Escrow releases the reward a single time, and the completed contribution lands in the developer's Passport.",
  },
];

export default function Home() {
  const { address } = useWallet();
  const [featured, setFeatured] = useState<Bounty[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState(false);

  // Re-read whenever any on-chain change is announced, so the featured
  // bounties update without a manual refresh.
  const refreshToken = useChainRefresh();

  useEffect(() => {
    let cancelled = false;
    // Schedule the fetch as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(async () => {
      try {
        const all = await listBounties();
        if (cancelled) return;
        const open = all.filter((b) => b.status === "open");
        const funded = all.filter((b) => b.status === "funded");
        setFeatured([...open, ...funded].slice(0, 3));
      } catch (err) {
        if (cancelled) return;
        if (err instanceof RealmNotDeployedError) {
          setNotDeployed(true);
        } else {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);
  return (
    <div className="flex flex-col gap-10">
      <section className="pt-6">
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-400">
          Gno.land · Onyx testnet
        </p>
        <h1 className="mt-3 max-w-3xl text-3xl font-bold leading-tight tracking-tight sm:text-5xl">
          Proof of Work. Proof of Contribution. Fair Rewards.
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-zinc-400">
          BountyRail is a decentralized contribution marketplace. Projects
          publish funded tasks, developers submit verifiable work, reviewers
          approve it, and rewards are released transparently — with every
          completed contribution building a portable, verifiable record.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/bounties"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400"
          >
            Browse bounties
          </Link>
          <Link
            href="/bounties/new"
            className="rounded-lg border border-zinc-700 px-5 py-2.5 font-medium text-zinc-100 hover:bg-zinc-800"
          >
            Create a bounty
          </Link>
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-semibold">How it works</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s) => (
            <div
              key={s.n}
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 font-bold text-emerald-400">
                {s.n}
              </div>
              <h3 className="mt-3 font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                {s.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-semibold">Featured bounties</h2>
        <p className="mt-2 text-sm text-zinc-400">
          Live bounties from the Gno realm — open for work, newest first.
        </p>
        {error ? (
          <p className="mt-4 text-sm text-red-300">
            Could not read the realm: {error}
          </p>
        ) : notDeployed ? (
          <div className="mt-4 rounded-xl border border-dashed border-zinc-700 p-8 text-center text-zinc-500">
            The BountyRail realm is not deployed on the connected chain yet —
            no bounties to show.
          </div>
        ) : featured === null ? (
          <p className="mt-4 animate-pulse text-sm text-zinc-500">
            Loading live bounties…
          </p>
        ) : featured.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-zinc-700 p-8 text-center text-zinc-500">
            No bounties on-chain yet —{" "}
            <Link href="/bounties/new" className="text-emerald-400 underline">
              be the first to create one
            </Link>
            .
          </div>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {featured.map((b) => (
              <Link
                key={b.id}
                href={`/bounties/${b.id}`}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 hover:border-emerald-400/50"
              >
                <p className="font-semibold">{b.title}</p>
                <p className="mt-1 text-sm text-zinc-400">
                  {formatGnot(b.budgetUgnot)} GNOT · {b.status}
                </p>
                <p className="mt-2 line-clamp-2 text-sm text-zinc-500">
                  {b.description}
                </p>
              </Link>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6">
        <h2 className="text-xl font-semibold">The Contribution Passport</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Reputation earned only through accepted, settled work — never bought,
          transferred or self-reported. Owners see completed bounties, rewards
          earned, who verified the work, evidence links and dispute history,
          all backed by the realm.
        </p>
        {address ? (
          <Link
            href={`/passport/${address}`}
            className="mt-4 inline-block text-sm font-medium text-emerald-400 underline"
          >
            See your Passport →
          </Link>
        ) : (
          <Link
            href="/dashboard"
            className="mt-4 inline-block text-sm font-medium text-emerald-400 underline"
          >
            Connect a wallet to see your Passport →
          </Link>
        )}
      </section>
    </div>
  );
}
