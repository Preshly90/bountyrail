// Contribution Passport — reads live realm state (no mocked history).
// The record derives ONLY from settlements: a developer's earned
// reputation is what the realm actually paid them, with the submission
// and bounty behind each payment. A rejected or merely approved (but
// unpaid) submission never appears as earned work.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { shortAddress } from "../../../src/components/WalletProvider";
import { MetricCard } from "../../../src/components/SharedUi";
import { ProvenanceBadge } from "../../../src/components/ProvenanceBadge";
import { GNO_CHAIN_ID, GNO_RPC_URL, REALM_PATH, realmWebUrl } from "../../../src/lib/config";
import {
  RealmNotDeployedError,
  dateFromDeadlineHeight,
  estimateBlockTimeSeconds,
  formatGnot,
  getChainInfo,
  getPassport,
  isGnoAddress,
  type Passport,
} from "../../../src/lib/gno";
import {
  buildVerificationSummary,
  provenanceOf,
} from "../../../src/lib/passportProvenance";
import { useChainRefresh } from "../../../src/lib/chainRefresh";

export default function PassportPage({
  params,
}: {
  params: Promise<{ address: string }>;
}) {
  const [address, setAddress] = useState<string | null>(null);

  useEffect(() => {
    void params.then((p) => setAddress(p.address ?? ""));
  }, [params]);

  const [passport, setPassport] = useState<Passport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notDeployed, setNotDeployed] = useState(false);
  const [chainHeight, setChainHeight] = useState<number | null>(null);
  const [blockTime, setBlockTime] = useState(3.4);

  const validAddress = address !== null && isGnoAddress(address);

  // Re-read whenever any on-chain change is announced, so a completed
  // contribution lands in the Passport without a manual refresh.
  const refreshToken = useChainRefresh();

  const load = useCallback(async () => {
    if (address === null) return;
    try {
      const [p, info, bt] = await Promise.all([
        getPassport(address),
        getChainInfo().catch(() => null),
        estimateBlockTimeSeconds(),
      ]);
      // All state updates happen after the await, in the promise
      // continuation — the effect below only starts the fetch, it never
      // sets state synchronously (react-hooks/set-state-in-effect).
      setPassport(p);
      setBlockTime(bt);
      setError(null);
      setNotDeployed(false);
      if (info) setChainHeight(info.height);
    } catch (err) {
      if (err instanceof RealmNotDeployedError) {
        setNotDeployed(true);
        setPassport(null);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, [address]);

  useEffect(() => {
    if (!validAddress) return;
    // Schedule the fetch as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(() => void load());
  }, [validAddress, load, refreshToken]);

  const paidLabel = (paidHeight: number) => {
    if (chainHeight === null) return `block ${paidHeight}`;
    const d = dateFromDeadlineHeight(paidHeight, chainHeight, blockTime);
    return `${d.toLocaleDateString()} · block ${paidHeight}`;
  };

  // Integrity check: the profile counters and the settlement list are
  // two views of the same on-chain record. If they ever disagree, the
  // settlement list below is the authoritative one — say so plainly.
  const totals = useMemo(() => {
    if (!passport) return null;
    const entriesTotal = passport.entries.reduce(
      (s, e) => s + e.settlement.amountUgnot,
      0,
    );
    return {
      entriesTotal,
      agrees:
        entriesTotal === passport.profile.totalEarnedUgnot &&
        passport.entries.length === passport.profile.completed,
    };
  }, [passport]);

  // Read-only verification summary, derived only from the on-chain
  // records above — settlement ids + paid block heights, dispute
  // outcomes, and whether the profile counters agree with them.
  const verification = useMemo(
    () => (passport ? buildVerificationSummary(passport) : null),
    [passport],
  );

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Contribution Passport</h1>
        <p className="mt-1 font-mono text-sm text-zinc-400 break-all">
          {address}
        </p>
        <p className="mt-2 max-w-2xl text-zinc-400">
          A verified history of completed work — bounties settled, rewards
          earned, who verified the work, evidence links and dispute outcomes.
          Reputation here is earned only through accepted and settled work.
        </p>
      </div>

      {address !== null && !validAddress && (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          &ldquo;{address || "(empty)"}&rdquo; is not a valid Gno address
          (expected <code className="font-mono">g1…</code>, 40 characters).
        </div>
      )}

      {notDeployed && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          The BountyRail realm is not deployed at{" "}
          <code className="font-mono">{REALM_PATH}</code> on {GNO_CHAIN_ID}{" "}
          yet, so there is no on-chain contribution history to show. The
          realm runs locally under gnodev for development; testnet deployment
          lands in Phase 9 once the deployer wallet is ready.
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not read the Passport: {error}{" "}
          <button onClick={() => void load()} className="underline">
            Retry
          </button>
        </div>
      )}

      {validAddress && !notDeployed && passport === null && !error && (
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="h-4 w-1/2 rounded bg-zinc-800" />
              <div className="mt-3 h-6 w-1/3 rounded bg-zinc-800" />
            </div>
          ))}
        </div>
      )}

      {passport && (
        <>
          <p className="max-w-2xl text-sm leading-relaxed text-zinc-400">
            Every field below carries a provenance label.{" "}
            <span className="font-medium text-zinc-200">
              Verified on-chain
            </span>{" "}
            means the value comes from a realm record — a settlement, a
            dispute, or a profile counter the chain maintains.{" "}
            <span className="font-medium text-zinc-200">User-provided</span>{" "}
            means a person typed it: it is shown as written and is never
            proof of completed work. A link never proves work — the
            settlement record does.
          </p>

          <div className="grid gap-4 sm:grid-cols-4">
            <MetricCard
              label="Completed bounties"
              value={String(passport.profile.completed)}
              sub="Settled and paid by the realm"
            />
            <MetricCard
              label="Rewards earned"
              value={`${formatGnot(passport.profile.totalEarnedUgnot)} GNOT`}
              sub="Released from escrow"
            />
            <MetricCard
              label="Submissions"
              value={String(passport.profile.submissions)}
              sub="All statuses, including unsettled"
            />
            <MetricCard
              label="Disputes"
              value={String(passport.disputedSubmissions.length)}
              sub="Submissions currently in disputed status"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <ProvenanceBadge provenance={provenanceOf("completed")} />
            <span className="text-xs text-zinc-500">
              The four figures above are realm-maintained counters.
            </span>
          </div>

          {verification && (
            <section
              aria-label="Verification summary"
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-xl font-semibold">Verification summary</h2>
                <ProvenanceBadge provenance="verified" />
              </div>
              <p className="mt-1 text-sm text-zinc-400">
                Read-only, derived from the settlement and dispute records
                below — nothing here is claimed beyond what the realm data
                supports.
              </p>
              <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
                <div>
                  <dt className="text-zinc-500">Settlements on record</dt>
                  <dd className="text-zinc-200">
                    {verification.settlementCount} ·{" "}
                    {formatGnot(verification.totalEarnedUgnot)} GNOT released
                  </dd>
                </div>
                <div>
                  <dt className="text-zinc-500">Dispute outcomes</dt>
                  <dd className="text-zinc-200">
                    {verification.disputes.total} total ·{" "}
                    {verification.disputes.overturned} overturned ·{" "}
                    {verification.disputes.upheld} upheld ·{" "}
                    {verification.disputes.open} open
                  </dd>
                </div>
              </dl>
              {verification.settlementRefs.length > 0 && (
                <div className="mt-4">
                  <h3 className="text-sm font-medium text-zinc-300">
                    Settlement references
                  </h3>
                  <ul className="mt-2 flex flex-col gap-1 text-sm text-zinc-400">
                    {verification.settlementRefs.map((r) => (
                      <li key={r.id} className="break-words">
                        Settlement #{r.id} —{" "}
                        {formatGnot(r.amountUgnot)} GNOT, paid at block{" "}
                        {r.paidHeight}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-2 text-xs text-zinc-500">
                    The realm records no transaction hash on a settlement, so
                    the settlement number and paid block height are the
                    reference.
                  </p>
                </div>
              )}
              {!verification.profileAgrees && (
                <p className="mt-4 rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
                  The profile totals and the settlement records disagree —
                  the settlement list is the authoritative record. Profile
                  says {passport.profile.completed} completed /{" "}
                  {formatGnot(passport.profile.totalEarnedUgnot)} GNOT; the
                  settlements total {passport.entries.length} /{" "}
                  {formatGnot(totals?.entriesTotal ?? 0)} GNOT.
                </p>
              )}
              {verification.profileAgrees && (
                <p className="mt-4 text-sm text-zinc-400">
                  ✓ Profile counters agree with the settlement list.
                </p>
              )}
            </section>
          )}

          {passport.profile.completed === 0 &&
            passport.profile.submissions === 0 && (
              <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
                No on-chain history yet for this address. Reputation is
                earned only through accepted and settled work — submit to an
                open bounty and have it approved and paid to appear here.
              </div>
            )}

          {passport.profile.completed === 0 &&
            passport.profile.submissions > 0 && (
              <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
                No settled work yet — {passport.profile.submissions}{" "}
                submission{passport.profile.submissions === 1 ? "" : "s"}{" "}
                recorded, but none has been approved and paid. Pending,
                rejected and approved-but-unpaid work does not count as
                earned reputation.
              </div>
            )}

          {passport.entries.length > 0 && (
            <div>
              <h2 className="text-xl font-semibold">Completed work</h2>
              <p className="mt-1 text-sm text-zinc-400">
                Every entry is a settlement the realm actually paid, with the
                submission and bounty behind it.
              </p>
              <div className="mt-4 flex flex-col gap-4">
                {passport.entries.map((entry) => (
                  <article
                    key={entry.settlement.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <h3 className="flex min-w-0 flex-wrap items-center gap-2 font-semibold leading-snug break-words">
                        {entry.bounty ? (
                          <Link
                            href={`/bounties/${entry.bounty.id}`}
                            className="text-emerald-400 underline"
                          >
                            {entry.bounty.title}
                          </Link>
                        ) : (
                          `Bounty #${entry.settlement.bountyId}`
                        )}
                        <ProvenanceBadge
                          provenance={provenanceOf("bountyTitle")}
                        />
                      </h3>
                      <span className="flex shrink-0 flex-wrap items-center gap-2">
                        <span className="font-bold text-emerald-400">
                          {formatGnot(entry.settlement.amountUgnot)} GNOT
                        </span>
                        <ProvenanceBadge
                          provenance={provenanceOf("settlementAmount")}
                        />
                      </span>
                    </div>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-500">
                      <span>
                        Paid {paidLabel(entry.settlement.paidHeight)} ·
                        settlement #{entry.settlement.id} · submission #
                        {entry.settlement.submissionId}
                      </span>
                      <ProvenanceBadge
                        provenance={provenanceOf("settlementBlock")}
                      />
                    </p>
                    {entry.bounty && (
                      <p className="mt-2 text-sm text-zinc-400">
                        Verified by{" "}
                        <span className="font-mono text-xs break-all text-zinc-300">
                          {entry.bounty.reviewer}
                        </span>
                      </p>
                    )}
                    {entry.submission && (
                      <div className="mt-2 text-sm text-zinc-400">
                        {entry.submission.reason && (
                          <p className="flex flex-wrap items-center gap-2">
                            <span>
                              Reviewer&apos;s reason: &ldquo;
                              {entry.submission.reason}&rdquo;
                            </span>
                            <ProvenanceBadge
                              provenance={provenanceOf("reviewerReason")}
                            />
                          </p>
                        )}
                        <p className="mt-1 flex flex-wrap items-center gap-2">
                          <span>Evidence:</span>
                          {entry.submission.evidenceRef ? (
                            <a
                              href={entry.submission.evidenceRef}
                              target="_blank"
                              rel="noreferrer"
                              className="text-emerald-400 underline break-all"
                            >
                              {entry.submission.evidenceRef}
                            </a>
                          ) : (
                            <span className="font-mono text-xs break-all">
                              {entry.submission.evidenceHash}
                            </span>
                          )}
                          <ProvenanceBadge
                            provenance={provenanceOf(
                              entry.submission.evidenceRef
                                ? "evidenceLink"
                                : "evidenceHash",
                            )}
                          />
                        </p>
                        {entry.submission.evidenceRef && (
                          <p className="mt-1 text-xs text-zinc-500">
                            A link is user-provided and does not prove
                            completed work — the settlement above is the
                            proof.
                          </p>
                        )}
                        {entry.submission.evidenceRef &&
                          entry.submission.evidenceHash && (
                            <p className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-zinc-500 break-all">
                              <span>{entry.submission.evidenceHash}</span>
                              <ProvenanceBadge
                                provenance={provenanceOf("evidenceHash")}
                              />
                            </p>
                          )}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold">Dispute history</h2>
              <ProvenanceBadge provenance="verified" />
            </div>
            {verification && verification.disputes.total > 0 && (
              <p className="mt-1 text-sm text-zinc-400">
                {verification.disputes.total} dispute
                {verification.disputes.total === 1 ? "" : "s"} on record:{" "}
                {verification.disputes.overturned} overturned (the rejection
                was wrong), {verification.disputes.upheld} upheld (the
                rejection stands), {verification.disputes.open} still open.
              </p>
            )}
            {passport.disputes.length === 0 ? (
              <p className="mt-2 rounded-xl border border-dashed border-zinc-700 p-5 text-sm text-zinc-500">
                No disputes on record for this developer. A dispute appears
                here once a developer challenges a rejection — with who
                disputed, what was decided and the outcome.
              </p>
            ) : (
              <div className="mt-4 flex flex-col gap-4">
                {passport.disputes.map(({ dispute: d, submission: s, bounty: b }) => (
                  <article
                    key={d.id}
                    className="rounded-xl border border-amber-400/40 bg-amber-400/5 p-5"
                  >
                    <p className="font-semibold break-words">
                      Dispute #{d.id} · submission #{d.submissionId} on{" "}
                      <Link
                        href={`/bounties/${d.bountyId}`}
                        className="text-emerald-400 underline"
                      >
                        bounty #{d.bountyId}
                      </Link>
                      {b ? ` — ${b.title}` : ""}{" "}
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
                          d.status === "overturned"
                            ? "border-success/40 bg-success/10 text-green-300"
                            : d.status === "upheld"
                              ? "border-warning/40 bg-warning/10 text-amber-300"
                              : "border-line-strong bg-surface-raised text-zinc-200"
                        }`}
                      >
                        <span aria-hidden="true">
                          {d.status === "overturned"
                            ? "✓"
                            : d.status === "upheld"
                              ? "■"
                              : "●"}
                        </span>
                        {d.status === "open"
                          ? "Open"
                          : d.status === "overturned"
                            ? "Overturned"
                            : "Upheld"}
                      </span>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-zinc-400">
                      <span>
                        Disputed by{" "}
                        <span className="font-mono" title={d.disputer}>
                          {shortAddress(d.disputer)}
                        </span>{" "}
                        at block {d.openedHeight}: “{d.reason}”
                      </span>
                      <ProvenanceBadge
                        provenance={provenanceOf("disputeReason")}
                      />
                    </p>
                    {s && (
                      <p className="mt-1 text-sm text-zinc-400">
                        The submission was rejected
                        {s.reason ? ` — ${s.reason}` : ""} and challenged.
                      </p>
                    )}
                    <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                      <span
                        className={
                          d.status === "overturned"
                            ? "font-medium text-emerald-400"
                            : d.status === "upheld"
                              ? "font-medium text-amber-300"
                              : "font-medium text-zinc-200"
                        }
                      >
                        {d.status === "open"
                          ? "Still open — settlement is locked"
                          : d.status === "overturned"
                            ? "Overturned — the rejection was wrong, the submission was approved"
                            : "Upheld — the rejection stands"}
                      </span>
                      <ProvenanceBadge
                        provenance={provenanceOf("disputeDecision")}
                      />
                      {d.resolution && (
                        <span className="text-zinc-300">
                          {" "}
                          — {d.resolution}
                          {d.resolvedHeight > 0 &&
                            ` (block ${d.resolvedHeight})`}
                        </span>
                      )}
                    </p>
                  </article>
                ))}
              </div>
            )}
          </div>
        </>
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
    </div>
  );
}
