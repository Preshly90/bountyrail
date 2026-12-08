// Developer dashboard — every figure comes from live realm state, nothing
// mocked: the Contribution Passport for the connected wallet (completed
// tasks, total earned), the wallet's own submissions, and the bounties it
// owns or reviews. Before the realm is deployed the page says so instead
// of showing zeros; disconnected, it asks for the wallet.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useWallet } from "../../src/components/WalletProvider";
import {
  EmptyState,
  ErrorState,
  MetricCard,
  SkeletonCard,
} from "../../src/components/SharedUi";
import {
  RealmNotDeployedError,
  formatGnot,
  getPassport,
  listBounties,
  listSubmissions,
  type Bounty,
  type Passport,
  type Submission,
} from "../../src/lib/gno";
import { useChainRefresh } from "../../src/lib/chainRefresh";
import {
  DISCONNECT_NOTE,
  describeWalletState,
} from "../../src/lib/walletSession";

export default function DashboardPage() {
  const {
    address,
    chainId: walletChainId,
    status: walletStatus,
    connect,
    switchNetwork,
    retryConnectionCheck,
  } = useWallet();
  const [passport, setPassport] = useState<Passport | null>(null);
  const [mySubmissions, setMySubmissions] = useState<Submission[] | null>(
    null,
  );
  const [myBounties, setMyBounties] = useState<Bounty[] | null>(null);
  // Marketplace-wide figures, computed from the same realm read — never
  // invented: open bounties and the GNOT actually held in escrow.
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [fundedUgnot, setFundedUgnot] = useState<number | null>(null);
  // Pending submissions on bounties this wallet reviews.
  const [awaitingReview, setAwaitingReview] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState(false);

  const load = useCallback(async () => {
    if (!address) return;
    setError(null);
    setNotDeployed(false);
    try {
      const [pp, subs, bs] = await Promise.all([
        getPassport(address),
        listSubmissions(),
        listBounties(),
      ]);
      setPassport(pp);
      setMySubmissions(subs.filter((s) => s.developer === address));
      setMyBounties(
        bs.filter((b) => b.owner === address || b.reviewer === address),
      );
      setOpenCount(bs.filter((b) => b.status === "open").length);
      setFundedUgnot(
        bs.reduce((sum, b) => sum + (b.fundedUgnot > 0 ? b.fundedUgnot : 0), 0),
      );
      const reviewIds = new Set(
        bs.filter((b) => b.reviewer === address).map((b) => b.id),
      );
      setAwaitingReview(
        subs.filter(
          (s) => reviewIds.has(s.bountyId) && s.status === "pending",
        ).length,
      );
    } catch (err) {
      if (err instanceof RealmNotDeployedError) {
        setNotDeployed(true);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [address]);

  // Re-read whenever any on-chain change is announced, so the dashboard
  // shows a newly created / funded / paid bounty without a manual refresh.
  const refreshToken = useChainRefresh();

  useEffect(() => {
    if (!address) return;
    // Schedule the fetch as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(() => void load());
  }, [address, load, refreshToken]);

  const loading = !!address && !error && !notDeployed && passport === null;
  const pendingCount = mySubmissions?.filter(
    (s) => s.status === "pending",
  ).length;

  // The wallet panel shows the current session state's own copy and
  // recovery action — a wrong network offers a switch, a timeout offers
  // a no-popup recheck, a missing extension offers the install link.
  const walletCopy =
    walletStatus === "connected"
      ? null
      : describeWalletState({
          status: walletStatus,
          address,
          chainId: walletChainId,
          error: null,
          canSign: false,
          lastVerifiedAt: null,
        });
  const walletAction = () => {
    if (walletStatus === "wrong-network") void switchNetwork();
    else if (walletStatus === "timed-out" || walletStatus === "locked")
      void retryConnectionCheck();
    else void connect();
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Developer dashboard</h1>
        <p className="mt-1 text-zinc-400">
          Active contributions, submissions, pending approvals, completed
          tasks and earnings — all read from the realm.
        </p>
      </div>

      {walletStatus !== "connected" || !address ? (
        <EmptyState
          action={
            walletStatus === "unavailable" ? (
              <a
                href="https://adena.app/"
                target="_blank"
                rel="noreferrer"
                className="inline-block min-h-11 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-emerald-950 hover:bg-emerald-400"
              >
                Get Adena
              </a>
            ) : (
              <button
                onClick={walletAction}
                disabled={walletStatus === "connecting"}
                className="min-h-11 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
              >
                {walletStatus === "connecting"
                  ? "Connecting…"
                  : (walletCopy?.actionLabel ?? "Connect Adena")}
              </button>
            )
          }
        >
          {walletCopy ? (
            <>
              <span className="font-medium text-zinc-200">
                {walletCopy.title}.
              </span>{" "}
              {walletCopy.body}
            </>
          ) : (
            "Connect your Adena wallet to see your real contributions here — your Passport stats, submissions and the bounties you own or review. Nothing is shown until then."
          )}
        </EmptyState>
      ) : error ? (
        <ErrorState
          message={`Could not load your dashboard: ${error}`}
          onRetry={() => void load()}
        />
      ) : notDeployed ? (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          The BountyRail realm is not deployed on the connected chain yet, so
          there is no dashboard data to show.
        </div>
      ) : (
        <>
          {loading ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((i) => (
                <SkeletonCard key={i} />
              ))}
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <MetricCard
                label="Open bounties"
                value={openCount === null ? "…" : String(openCount)}
                sub="In the marketplace right now"
              />
              <MetricCard
                label="Funded value"
                value={
                  fundedUgnot === null
                    ? "…"
                    : `${formatGnot(fundedUgnot)} GNOT`
                }
                sub="Held in realm escrow across funded bounties"
              />
              <MetricCard
                label="Awaiting your review"
                value={awaitingReview === null ? "…" : String(awaitingReview)}
                sub="Pending submissions on bounties you review"
              />
              <MetricCard
                label="Completed tasks"
                value={
                  passport === null ? "…" : String(passport.profile.completed)
                }
                sub={
                  passport === null
                    ? undefined
                    : `${formatGnot(passport.profile.totalEarnedUgnot)} GNOT earned · ${passport.profile.submissions} submissions`
                }
              />
            </div>
          )}

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">My submissions</h2>
            {loading ? (
              <p className="mt-2 animate-pulse text-sm text-zinc-500">
                Loading…
              </p>
            ) : mySubmissions && mySubmissions.length === 0 ? (
              <EmptyState
                action={
                  <Link
                    href="/bounties"
                    className="text-emerald-400 underline"
                  >
                    Browse the marketplace
                  </Link>
                }
              >
                No submissions yet. Pick a bounty in the marketplace and
                submit your work.
              </EmptyState>
            ) : (
              <ul className="mt-3 flex flex-col gap-2">
                {mySubmissions?.map((s) => (
                  <li
                    key={s.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm"
                  >
                    <span>
                      Submission #{s.id} on{" "}
                      <Link
                        href={`/bounties/${s.bountyId}`}
                        className="text-emerald-400 underline"
                      >
                        bounty #{s.bountyId}
                      </Link>
                    </span>
                    <span className="text-zinc-400">
                      {s.status}
                      {s.status === "pending" ? " · awaiting review" : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {pendingCount !== undefined && (pendingCount ?? 0) > 0 && (
              <p className="mt-3 text-sm text-zinc-400">
                {pendingCount} of your submission
                {pendingCount === 1 ? " is" : "s are"} pending a reviewer
                decision.
              </p>
            )}
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">Bounties I own or review</h2>
            {loading ? (
              <p className="mt-2 animate-pulse text-sm text-zinc-500">
                Loading…
              </p>
            ) : myBounties && myBounties.length === 0 ? (
              <EmptyState
                action={
                  <Link
                    href="/bounties/new"
                    className="text-emerald-400 underline"
                  >
                    Create one
                  </Link>
                }
              >
                No bounties yet. Create one to fund work.
              </EmptyState>
            ) : (
              <ul className="mt-3 flex flex-col gap-2">
                {myBounties?.map((b) => (
                  <li
                    key={b.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 px-3 py-2 text-sm"
                  >
                    <Link
                      href={`/bounties/${b.id}`}
                      className="min-w-0 break-words text-emerald-400 underline"
                    >
                      #{b.id} {b.title}
                    </Link>
                    <span className="text-zinc-400">
                      {b.status} · {formatGnot(b.budgetUgnot)} GNOT
                      {b.owner === address ? " · owner" : " · reviewer"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="text-sm text-zinc-500">
            Full settlement history lives on your{" "}
            <Link
              href={`/passport/${address}`}
              className="text-emerald-400 underline"
            >
              Contribution Passport
            </Link>
            .
          </p>
          <p className="text-xs text-zinc-500">{DISCONNECT_NOTE}</p>
        </>
      )}
    </div>
  );
}
