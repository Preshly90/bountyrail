// Escrow dashboard — every figure comes from live realm state, nothing
// mocked: funded totals from listBounties, released totals and the
// settlement table from listSettlements, pending release from approved
// submissions with no settlement yet (listSubmissions), disputed from
// bounties in disputed status. Before the realm is deployed the page says
// so instead of showing zeros.
"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import PhaseNotice from "../components/PhaseNotice";
import { shortAddress } from "../../src/components/WalletProvider";
import {
  formatGnot,
  listBounties,
  listSettlements,
  listSubmissions,
  type Bounty,
  type Settlement,
} from "../../src/lib/gno";
import { useChainRefresh } from "../../src/lib/chainRefresh";

export default function EscrowPage() {
  const [bounties, setBounties] = useState<Bounty[] | null>(null);
  const [settlements, setSettlements] = useState<Settlement[] | null>(null);
  const [pendingUgnot, setPendingUgnot] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Re-read whenever any on-chain change is announced, so escrow totals
  // move as soon as a bounty is funded or a reward is released.
  const refreshToken = useChainRefresh();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [bs, sts, subs] = await Promise.all([
          listBounties(),
          listSettlements(),
          listSubmissions(),
        ]);
        if (cancelled) return;
        setBounties(bs);
        setSettlements(sts);
        const budgetById = new Map(bs.map((b) => [b.id, b.budgetUgnot]));
        const settledSids = new Set(sts.map((s) => s.submissionId));
        let pending = 0;
        for (const sub of subs) {
          if (sub.status === "approved" && !settledSids.has(sub.id)) {
            pending += budgetById.get(sub.bountyId) ?? 0;
          }
        }
        setPendingUgnot(pending);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [refreshToken]);

  const fundedUgnot = bounties?.reduce((sum, b) => sum + b.fundedUgnot, 0);
  const releasedUgnot = settlements?.reduce((sum, s) => sum + s.amountUgnot, 0);
  const disputedUgnot = bounties
    ?.filter((b) => b.status === "disputed")
    .reduce((sum, b) => sum + b.budgetUgnot, 0);

  const cards: Array<[string, string]> = [
    ["Funded", fundedUgnot === undefined ? "…" : `${formatGnot(fundedUgnot)} GNOT`],
    ["Pending release", pendingUgnot === null ? "…" : `${formatGnot(pendingUgnot)} GNOT`],
    ["Released", releasedUgnot === undefined ? "…" : `${formatGnot(releasedUgnot)} GNOT`],
    ["Disputed", disputedUgnot === undefined ? "…" : `${formatGnot(disputedUgnot)} GNOT`],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Escrow dashboard</h1>
        <p className="mt-1 text-zinc-400">
          Funded, pending, released and disputed rewards — with transaction
          references, straight from the realm.
        </p>
      </div>

      {error ? (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not load escrow state: {error}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-4">
            {cards.map(([label, value]) => (
              <div
                key={label}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
              >
                <p className="text-sm text-zinc-400">{label}</p>
                <p className="mt-1 text-xl font-bold">{value}</p>
              </div>
            ))}
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">Settlements</h2>
            {settlements === null ? (
              <p className="mt-2 animate-pulse text-sm text-zinc-500">Loading…</p>
            ) : settlements.length === 0 ? (
              <p className="mt-2 text-sm text-zinc-400">
                No rewards released yet. When an approved submission is paid,
                the settlement — submission, bounty, recipient, amount and
                block — is recorded on-chain here.
              </p>
            ) : (
              <div className="overflow-x-auto">
              <table className="mt-3 w-full text-left text-sm">
                <thead>
                  <tr className="text-zinc-500">
                    <th className="py-1 pr-3 font-medium">Bounty</th>
                    <th className="py-1 pr-3 font-medium">Submission</th>
                    <th className="py-1 pr-3 font-medium">Paid to</th>
                    <th className="py-1 pr-3 font-medium">Amount</th>
                    <th className="py-1 font-medium">Block</th>
                  </tr>
                </thead>
                <tbody>
                  {settlements.map((s) => (
                    <tr key={s.id} className="border-t border-zinc-800">
                      <td className="py-2 pr-3">
                        <Link
                          href={`/bounties/${s.bountyId}`}
                          className="text-emerald-400 underline"
                        >
                          #{s.bountyId}
                        </Link>
                      </td>
                      <td className="py-2 pr-3 font-mono">#{s.submissionId}</td>
                      <td className="py-2 pr-3 font-mono" title={s.recipient}>
                        {shortAddress(s.recipient)}
                      </td>
                      <td className="py-2 pr-3">{formatGnot(s.amountUgnot)} GNOT</td>
                      <td className="py-2 font-mono">{s.paidHeight}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            )}
          </div>

          <p className="text-xs text-zinc-500">
            Funded counts every bounty&apos;s escrowed balance; released counts
            every on-chain settlement record. A reward can only leave escrow
            once — a second release for the same approved submission fails in
            the realm.
          </p>
        </>
      )}

      <PhaseNotice text="Escrow accounting is live — funded rewards are held by the realm and release exactly once to an approved submission. Disputes are live too: a rejected submission can be disputed, which locks the bounty until the owner resolves it." />
    </div>
  );
}
