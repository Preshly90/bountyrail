// Submission review — reviewer-only decisions, recorded on-chain.
// The authorized reviewer approves or rejects each pending submission
// with a reason; an approved reward is released exactly once from this
// page (ReleaseReward pays only the approved developer, so anyone may
// trigger it). A disputed bounty cannot pay out (Phase 6 seam).
"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import PhaseNotice from "../../components/PhaseNotice";
import { LifecycleTimeline } from "../../../src/components/LifecycleTimeline";
import { TxStatusStepper } from "../../../src/components/TxStatusStepper";
import { TxSummary } from "../../../src/components/TxSummary";
import { shortAddress, useWallet } from "../../../src/components/WalletProvider";
import { REALM_PATH, realmWebUrl, txRpcUrl } from "../../../src/lib/config";
import {
  buildApproveContributionCall,
  buildOpenDisputeCall,
  buildRejectContributionCall,
  buildReleaseRewardCall,
  buildResolveDisputeCall,
} from "../../../src/lib/adena";
import {
  createLoadEpoch,
  dateFromDeadlineHeight,
  estimateBlockTimeSeconds,
  formatGnot,
  getBounty,
  getChainInfo,
  getSettlementOrNull,
  listDisputesForBounty,
  listSubmissionsForBounty,
  pollUntil,
  actionLanded,
  type Bounty,
  type Dispute,
  type Settlement,
  type Submission,
} from "../../../src/lib/gno";
import { notifyChainChanged, useChainRefresh } from "../../../src/lib/chainRefresh";
import { buildTxSummary, useRealmCall } from "../../../src/lib/useRealmCall";

/** Readable message for a failed section read. */
function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Per-section read failures. A section that failed to load is recorded
 * here — it is never rendered as empty. Absent means it loaded fine.
 */
interface SectionErrors {
  submissions?: string;
  disputes?: string;
  settlements?: string;
}

export default function ReviewPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { address, status: walletStatus } = useWallet();
  const [id, setId] = useState<number | null>(null);
  const [bounty, setBounty] = useState<Bounty | null>(null);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [settlements, setSettlements] = useState<Map<number, Settlement>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // Sections that failed to load on the latest read — rendered as errors,
  // never as empty.
  const [sectionErrors, setSectionErrors] = useState<SectionErrors>({});
  // A background refresh that failed while a bounty was already on
  // screen: the last good state stays, with this banner on top.
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [chainHeight, setChainHeight] = useState<number | null>(null);
  const [blockTime, setBlockTime] = useState(3.4);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [resolveReasons, setResolveReasons] = useState<Record<number, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  // Which submission the in-flight transaction belongs to (drives the
  // per-card "Working…" label together with the hook's pending flag).
  const [busyId, setBusyId] = useState<number | null>(null);
  // Shared transaction UX (blueprint §4) for every write on this page
  // (approve / reject / dispute / resolve / release): preflight
  // summary, the five tx states, duplicate-submission guard, never a
  // blind resubmit. One instance for the page — its summary and
  // stepper render with the page-level action feedback below.
  const reviewTx = useRealmCall();
  const reviewTxPending =
    reviewTx.state.pending || reviewTx.state.phase === "preflight";

  useEffect(() => {
    void params.then((p) => setId(Number(p.id)));
  }, [params]);

  // Re-read whenever any on-chain change is announced (e.g. a submission
  // made on the bounty page), so review decisions never sit on stale state.
  const refreshToken = useChainRefresh();

  // Stale-response guard: every load takes an epoch, and only the latest
  // load may write state — a slow read that lands after a navigation or
  // a refresh must not overwrite the newer load's data.
  const loadEpochRef = useRef(createLoadEpoch());
  // The last bounty successfully read, so a background refresh that fails
  // can keep showing it instead of wiping the page to an error screen.
  const bountyRef = useRef<Bounty | null>(null);

  /**
   * Load the bounty and its sections. Returns true only when the bounty
   * read itself succeeded — callers that announce the change to other
   * pages (notifyChainChanged) must wait for that confirmation. Section
   * failures do not fail the load: each section records its own error
   * and the rest still render.
   */
  const load = useCallback(async (bountyId: number): Promise<boolean> => {
    const epoch = loadEpochRef.current.next();
    const isCurrent = () => loadEpochRef.current.isCurrent(epoch);
    setLoading(true);
    setError(null);
    setRefreshError(null);
    setSectionErrors({});
    try {
      const [b, info, bt] = await Promise.all([
        getBounty(bountyId),
        getChainInfo().catch(() => null),
        estimateBlockTimeSeconds(),
      ]);
      if (!isCurrent()) return false;
      setBounty(b);
      bountyRef.current = b;
      setBlockTime(bt);
      if (info) setChainHeight(info.height);
      // Submissions and disputes load independently: a failure in one
      // must not hide the other, and must never render as "none".
      const [subsResult, dispsResult] = await Promise.allSettled([
        listSubmissionsForBounty(bountyId),
        listDisputesForBounty(bountyId),
      ]);
      if (!isCurrent()) return false;
      const nextErrors: SectionErrors = {};
      let subs: Submission[] = [];
      if (subsResult.status === "fulfilled") {
        subs = subsResult.value;
        setSubmissions(subs);
      } else {
        nextErrors.submissions = errorMessage(subsResult.reason);
      }
      if (dispsResult.status === "fulfilled") {
        setDisputes(dispsResult.value);
      } else {
        nextErrors.disputes = errorMessage(dispsResult.reason);
      }
      // Settlements for approved submissions. A missing settlement is the
      // normal approved-but-unpaid case (getSettlementOrNull returns null
      // for it); only a real read failure is recorded as an error.
      const settled = new Map<number, Settlement>();
      const approved = subs.filter((s) => s.status === "approved");
      if (approved.length > 0) {
        const stResults = await Promise.allSettled(
          approved.map(async (s) => {
            const st = await getSettlementOrNull(s.id);
            return st ? { id: s.id, settlement: st } : null;
          }),
        );
        if (!isCurrent()) return false;
        for (const r of stResults) {
          if (r.status === "fulfilled") {
            if (r.value) settled.set(r.value.id, r.value.settlement);
          } else {
            nextErrors.settlements = errorMessage(r.reason);
          }
        }
      }
      if (!isCurrent()) return false;
      setSettlements(settled);
      setSectionErrors(nextErrors);
      return true;
    } catch (err) {
      if (!isCurrent()) return false;
      const message = errorMessage(err);
      // A background refresh failing must not wipe the bounty already on
      // screen — keep the last good state and say the refresh failed.
      // (The id check matters after navigation: a failed load for a new
      // bounty must not keep showing the previous bounty as current.)
      if (bountyRef.current && bountyRef.current.id === bountyId) {
        setRefreshError(message);
      } else {
        setError(message);
      }
      return false;
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Schedule the load as a microtask: the effect itself sets no state;
    // every update happens in the promise continuation, which the
    // react-hooks/set-state-in-effect rule permits.
    void Promise.resolve().then(() => {
      if (id !== null && Number.isInteger(id) && id > 0) void load(id);
      else if (id !== null) setError("Invalid bounty ID.");
    });
  }, [id, load, refreshToken]);

  function retryLoad() {
    if (id !== null && Number.isInteger(id) && id > 0) void load(id);
  }

  const isReviewer = !!address && !!bounty && address === bounty.reviewer;
  const isOwner = !!address && !!bounty && address === bounty.owner;
  const isDisputed = bounty?.status === "disputed";
  const openDispute = disputes.find((d) => d.status === "open") ?? null;

  function setReason(submissionId: number, value: string) {
    setReasons((prev) => ({ ...prev, [submissionId]: value }));
  }

  async function refreshAfter(
    action: string,
    check: (subs: Submission[]) => boolean,
  ) {
    if (id === null) return;
    setActionMsg(`${action} sent — waiting for the realm to record it…`);
    try {
      const updated = await pollUntil(() => listSubmissionsForBounty(id), check, {
        timeoutMs: 45_000,
        intervalMs: 2_000,
      });
      setSubmissions(updated);
      setActionMsg(`${action} confirmed on-chain.`);
      // Re-read everything (bounty, disputes, settlements) with the same
      // error discipline as the initial load, then announce it so the
      // bounty page, marketplace, dashboard and passport refetch
      // immediately — but only once that re-read has confirmed the new
      // state, never right after broadcast.
      const ok = await load(id);
      if (ok) notifyChainChanged();
    } catch {
      // Committed, RPC lagging: the optimistic state already shown is
      // correct. Re-read after a short delay and announce it only once
      // that re-read has confirmed the new state, so every page picks the
      // confirmed state up.
      setActionMsg(
        `${action} confirmed on-chain — the display is still catching up and will update shortly.`,
      );
      window.setTimeout(() => {
        if (id === null) return;
        void load(id).then((ok) => {
          if (ok) notifyChainChanged();
        });
      }, 5_000);
    }
  }

  async function onApprove(submission: Submission) {
    if (!bounty || !address || id === null) return;
    const reason = (reasons[submission.id] ?? "").trim();
    if (reason.length > 1000) {
      return setActionError("Reason must be at most 1000 characters.");
    }
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusyId(submission.id);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the approval landed).
    const confirmApprove = async () => {
      // Optimistic update: show the approval now; the confirming poll
      // replaces it with the on-chain record.
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submission.id ? { ...s, status: "approved", reason } : s,
        ),
      );
      await refreshAfter("Approve", (subs) =>
        subs.some((s) => s.id === submission.id && s.status === "approved"),
      );
    };
    // Preflight: the user confirms the decision before signing.
    reviewTx.begin(
      buildTxSummary({
        action: `Approve submission #${submission.id}`,
        functionName: "ApproveContribution",
        recipient: submission.developer,
        irreversibilityNote:
          "Approval is recorded on-chain with your reason. Approval alone never pays — the reward is released separately, exactly once.",
      }),
      {
        buildMessage: (caller) =>
          buildApproveContributionCall(caller, submission.id, reason),
        verifyLanded: () =>
          actionLanded(
            () => listSubmissionsForBounty(id),
            (subs) =>
              subs.some((s) => s.id === submission.id && s.status === "approved"),
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmApprove,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onReject(submission: Submission) {
    if (!bounty || !address || id === null) return;
    const reason = (reasons[submission.id] ?? "").trim();
    if (!reason) {
      return setActionError("A reason is required to reject a submission.");
    }
    if (reason.length > 1000) {
      return setActionError("Reason must be at most 1000 characters.");
    }
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusyId(submission.id);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the rejection landed).
    const confirmReject = async () => {
      // Optimistic update: show the rejection now; the confirming poll
      // replaces it with the on-chain record.
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submission.id ? { ...s, status: "rejected", reason } : s,
        ),
      );
      await refreshAfter("Reject", (subs) =>
        subs.some((s) => s.id === submission.id && s.status === "rejected"),
      );
    };
    // Preflight: the user confirms the decision before signing.
    reviewTx.begin(
      buildTxSummary({
        action: `Reject submission #${submission.id}`,
        functionName: "RejectContribution",
        recipient: submission.developer,
        irreversibilityNote:
          "Rejection is recorded on-chain with your reason. The developer may submit corrected work or open a dispute.",
      }),
      {
        buildMessage: (caller) =>
          buildRejectContributionCall(caller, submission.id, reason),
        verifyLanded: () =>
          actionLanded(
            () => listSubmissionsForBounty(id),
            (subs) =>
              subs.some((s) => s.id === submission.id && s.status === "rejected"),
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmReject,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onOpenDispute(submission: Submission) {
    if (!bounty || !address || id === null) return;
    const reason = (reasons[submission.id] ?? "").trim();
    if (!reason) {
      return setActionError("A reason is required to open a dispute.");
    }
    if (reason.length > 1000) {
      return setActionError("Reason must be at most 1000 characters.");
    }
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusyId(submission.id);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the dispute landed).
    const confirmDispute = async () => {
      // Optimistic update: the submission and the bounty both move to
      // "disputed" as soon as the dispute is opened.
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === submission.id ? { ...s, status: "disputed" } : s,
        ),
      );
      setBounty((prev) => (prev ? { ...prev, status: "disputed" } : prev));
      await refreshAfter("Dispute opened", (subs) =>
        subs.some((s) => s.id === submission.id && s.status === "disputed"),
      );
    };
    // Preflight: the user confirms the dispute before signing.
    reviewTx.begin(
      buildTxSummary({
        action: `Open a dispute on submission #${submission.id}`,
        functionName: "OpenDispute",
        irreversibilityNote:
          "Opening a dispute locks the bounty's settlement until the bounty owner resolves it. A resolved dispute is final.",
      }),
      {
        buildMessage: (caller) =>
          buildOpenDisputeCall(caller, submission.id, reason),
        verifyLanded: () =>
          actionLanded(
            () => listSubmissionsForBounty(id),
            (subs) =>
              subs.some((s) => s.id === submission.id && s.status === "disputed"),
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmDispute,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onResolveDispute(dispute: Dispute, overturn: boolean) {
    if (!bounty || !address || id === null) return;
    const reason = (resolveReasons[dispute.id] ?? "").trim();
    if (!reason) {
      return setActionError("A reason is required to resolve a dispute.");
    }
    if (reason.length > 1000) {
      return setActionError("Reason must be at most 1000 characters.");
    }
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusyId(dispute.submissionId);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the resolution landed).
    const confirmResolve = async () => {
      // Optimistic update: the dispute resolves and the submission lands
      // on its final status now; the confirming poll replaces them with
      // the on-chain record.
      const finalStatus = overturn ? "approved" : "rejected";
      const disputeStatus = overturn ? "overturned" : "upheld";
      setSubmissions((prev) =>
        prev.map((s) =>
          s.id === dispute.submissionId ? { ...s, status: finalStatus } : s,
        ),
      );
      setDisputes((prev) =>
        prev.map((d) =>
          d.id === dispute.id ? { ...d, status: disputeStatus } : d,
        ),
      );
      await refreshAfter(overturn ? "Dispute overturned" : "Dispute upheld", (subs) =>
        subs.some(
          (s) =>
            s.id === dispute.submissionId &&
            s.status === (overturn ? "approved" : "rejected"),
        ),
      );
    };
    // Preflight: the user confirms the resolution before signing.
    reviewTx.begin(
      buildTxSummary({
        action: overturn
          ? `Overturn dispute #${dispute.id} — approve submission #${dispute.submissionId}`
          : `Uphold dispute #${dispute.id} — keep submission #${dispute.submissionId} rejected`,
        functionName: "ResolveDispute",
        irreversibilityNote: overturn
          ? "Overturning approves the submission, and its reward can then be released exactly once. A resolved dispute is final."
          : "Upholding keeps the rejection and restores the bounty. A resolved dispute is final.",
      }),
      {
        buildMessage: (caller) =>
          buildResolveDisputeCall(caller, dispute.id, overturn, reason),
        verifyLanded: () =>
          actionLanded(
            () => listDisputesForBounty(id),
            (disps) =>
              disps.some((d) => d.id === dispute.id && d.status !== "open"),
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmResolve,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onRelease(submission: Submission) {
    if (!bounty || !address || id === null) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusyId(submission.id);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the settlement record exists).
    const confirmRelease = async () => {
      // Optimistic update: the escrow pays as soon as the wallet approves
      // — show the bounty as paid now; the confirming poll and the
      // settlement read below replace this with the on-chain record.
      setBounty((prev) => (prev ? { ...prev, status: "paid" } : prev));
      await refreshAfter("Release", (subs) =>
        subs.some((s) => s.id === submission.id && s.status === "approved"),
      );
      // refreshAfter reloads settlements; confirm the settlement exists.
      // A missing settlement means the release has not been recorded yet;
      // a read failure is reported, not mistaken for "not paid".
      let st: Settlement | null = null;
      try {
        st = await getSettlementOrNull(submission.id);
      } catch (err) {
        setActionMsg(
          `Reward release confirmed on-chain — the payment record could not be read just now (${errorMessage(err)}). Check the settlement below or retry.`,
        );
      }
      if (st) {
        setSettlements((prev) => new Map(prev).set(submission.id, st));
        setActionMsg(
          `Reward released: ${formatGnot(st.amountUgnot)} GNOT paid to ${shortAddress(st.recipient)} at block ${st.paidHeight}.`,
        );
      }
    };
    // Preflight replaces the old window.confirm. The verifying read is
    // the settlement record itself: "Paid" is only shown once
    // GetSettlement returns it — never from the tx hash alone.
    reviewTx.begin(
      buildTxSummary({
        action: `Release ${formatGnot(bounty.budgetUgnot)} GNOT for submission #${submission.id}`,
        functionName: "ReleaseReward",
        amountUgnot: bounty.budgetUgnot,
        recipient: submission.developer,
        irreversibilityNote:
          "The escrow pays exactly once — a second release is refused on-chain.",
      }),
      {
        buildMessage: (caller) =>
          buildReleaseRewardCall(caller, submission.id),
        verifyLanded: () =>
          actionLanded(
            () => getSettlementOrNull(submission.id),
            (st) => st !== null,
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmRelease,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  const inputCls =
    "rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none placeholder:text-zinc-500 focus:border-emerald-500";

  if (error) {
    return (
      <div className="flex flex-col gap-6">
        <Link href="/bounties" className="text-sm text-emerald-400 underline">
          ← Back to marketplace
        </Link>
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not load this bounty: {error}
        </div>
        {id !== null && Number.isInteger(id) && id > 0 && (
          <div>
            <button
              type="button"
              onClick={retryLoad}
              disabled={loading}
              className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
            >
              {loading ? "Retrying…" : "Retry"}
            </button>
          </div>
        )}
      </div>
    );
  }

  if (!bounty) {
    return (
      <div className="flex flex-col gap-6">
        <Link href="/bounties" className="text-sm text-emerald-400 underline">
          ← Back to marketplace
        </Link>
        <div className="animate-pulse rounded-xl border border-zinc-800 bg-zinc-900/60 p-8">
          <div className="h-6 w-2/3 rounded bg-zinc-800" />
          <div className="mt-4 h-4 w-full rounded bg-zinc-800" />
        </div>
      </div>
    );
  }

  const failedSections = [
    sectionErrors.submissions ? "submissions" : null,
    sectionErrors.disputes ? "disputes" : null,
    sectionErrors.settlements ? "settlements" : null,
  ].filter((x): x is string => x !== null);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href={`/bounties/${bounty.id}`}
          className="text-sm text-emerald-400 underline"
        >
          ← Back to bounty #{bounty.id}
        </Link>
        <h1 className="mt-2 text-3xl font-bold">Review submissions</h1>
        <p className="mt-1 text-zinc-400">
          {bounty.title}{" "}
          <span className="font-mono text-sm text-zinc-500">
            #{bounty.id} · {bounty.status} · {formatGnot(bounty.budgetUgnot)} GNOT
          </span>
        </p>
        <p className="mt-1 text-sm text-zinc-500">
          Reviewer:{" "}
          <span className="font-mono" title={bounty.reviewer}>
            {shortAddress(bounty.reviewer)}
          </span>
          {isReviewer
            ? " — that is you."
            : " — only this address can approve or reject."}
        </p>
      </div>

      <LifecycleTimeline
        bounty={bounty}
        submissions={submissions}
        settlements={[...settlements.values()]}
      />

      {refreshError && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Could not refresh this bounty: {refreshError} Showing the last
          loaded state.
          <button
            type="button"
            onClick={retryLoad}
            disabled={loading}
            className="ml-2 font-medium underline disabled:opacity-60"
          >
            {loading ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      {failedSections.length > 0 && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Some on-chain data could not be loaded ({failedSections.join(", ")}).
          What is shown below may be incomplete — a section that failed to
          load is not the same as an empty one.
          {sectionErrors.settlements &&
            " An approved submission shown without a payment may already be paid."}
          <button
            type="button"
            onClick={retryLoad}
            disabled={loading}
            className="ml-2 font-medium underline disabled:opacity-60"
          >
            {loading ? "Retrying…" : "Retry"}
          </button>
        </div>
      )}

      {isDisputed && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          This bounty is disputed — settlement is locked until the dispute is
          resolved. No reward can be released while the dispute is open.
          {openDispute && (
            <span className="mt-2 block text-amber-100">
              Dispute #{openDispute.id} on submission #
              {openDispute.submissionId} by{" "}
              <span className="font-mono" title={openDispute.disputer}>
                {shortAddress(openDispute.disputer)}
              </span>
              : “{openDispute.reason}” — only the bounty owner can resolve it.
            </span>
          )}
        </div>
      )}

      {walletStatus !== "connected" && (
        <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
          Connect a wallet (Adena) to review. Submissions below are read-only
          until then.
        </div>
      )}

      {sectionErrors.submissions ? (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          Could not load submissions: {sectionErrors.submissions}
          <button
            type="button"
            onClick={retryLoad}
            disabled={loading}
            className="ml-2 font-medium underline disabled:opacity-60"
          >
            {loading ? "Retrying…" : "Retry"}
          </button>
        </div>
      ) : submissions.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
          No submissions yet. When a developer submits work, it appears here
          for review.
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {submissions.map((s) => {
            const st = settlements.get(s.id);
            const createdDate =
              chainHeight !== null
                ? dateFromDeadlineHeight(s.createdHeight, chainHeight, blockTime)
                : null;
            const decidedDate =
              chainHeight !== null && s.decidedHeight > 0
                ? dateFromDeadlineHeight(s.decidedHeight, chainHeight, blockTime)
                : null;
            const canDecide =
              isReviewer && s.status === "pending" && !isDisputed;
            return (
              <li
                key={s.id}
                className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-zinc-200">
                    Submission #{s.id} ·{" "}
                    <span className="font-mono" title={s.developer}>
                      {shortAddress(s.developer)}
                    </span>
                  </span>
                  <span
                    className={
                      s.status === "approved"
                        ? "font-medium text-emerald-400"
                        : s.status === "rejected"
                          ? "font-medium text-red-300"
                          : s.status === "disputed"
                            ? "font-medium text-amber-300"
                            : "font-medium text-zinc-300"
                    }
                  >
                    {s.status}
                  </span>
                </div>

                <dl className="mt-2 flex flex-col gap-1 text-sm text-zinc-400">
                  {s.evidenceHash && (
                    <div>
                      <dt className="inline text-zinc-500">Evidence hash: </dt>
                      <dd className="inline break-all font-mono text-xs text-zinc-300">
                        {s.evidenceHash}
                      </dd>
                    </div>
                  )}
                  {s.evidenceRef && (
                    <div>
                      <dt className="inline text-zinc-500">Evidence: </dt>
                      <dd className="inline break-all">
                        {s.evidenceRef.startsWith("http") ? (
                          <a
                            href={s.evidenceRef}
                            target="_blank"
                            rel="noreferrer"
                            className="text-emerald-400 underline"
                          >
                            {s.evidenceRef}
                          </a>
                        ) : (
                          <span className="text-zinc-300">{s.evidenceRef}</span>
                        )}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="inline text-zinc-500">Submitted: </dt>
                    <dd className="inline text-zinc-300">
                      block {s.createdHeight}
                      {createdDate ? ` · ${createdDate.toLocaleString()}` : ""}
                    </dd>
                  </div>
                  {s.decidedHeight > 0 && (
                    <div>
                      <dt className="inline text-zinc-500">Decided: </dt>
                      <dd className="inline text-zinc-300">
                        block {s.decidedHeight}
                        {decidedDate ? ` · ${decidedDate.toLocaleString()}` : ""}
                      </dd>
                    </div>
                  )}
                  {s.reason && (
                    <div>
                      <dt className="inline text-zinc-500">Reviewer reason: </dt>
                      <dd className="inline text-zinc-300">{s.reason}</dd>
                    </div>
                  )}
                  {st && (
                    <div>
                      <dt className="inline text-zinc-500">Settlement: </dt>
                      <dd className="inline font-medium text-emerald-300">
                        {formatGnot(st.amountUgnot)} GNOT paid to{" "}
                        {shortAddress(st.recipient)} at block {st.paidHeight}
                      </dd>
                    </div>
                  )}
                </dl>

                {canDecide && (
                  <div className="mt-4 flex flex-col gap-3">
                    <label className="flex flex-col gap-1 text-sm">
                      <span className="font-medium text-zinc-200">
                        Decision reason
                      </span>
                      <input
                        value={reasons[s.id] ?? ""}
                        onChange={(e) => setReason(s.id, e.target.value)}
                        placeholder="Why this work is accepted or not (required to reject)"
                        className={inputCls}
                        maxLength={1000}
                      />
                    </label>
                    <div className="flex flex-wrap gap-3">
                      <button
                        type="button"
                        onClick={() => void onApprove(s)}
                        disabled={reviewTxPending}
                        className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                      >
                        {busyId === s.id && reviewTx.state.pending ? "Working…" : "Approve"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void onReject(s)}
                        disabled={reviewTxPending}
                        className="rounded-lg border border-red-400/50 px-5 py-2.5 font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-60"
                      >
                        {busyId === s.id && reviewTx.state.pending ? "Working…" : "Reject"}
                      </button>
                    </div>
                    <p className="text-xs text-zinc-500">
                      Approval alone never pays — the reward is released
                      separately, exactly once, after approval.
                    </p>
                  </div>
                )}

                {s.status === "approved" && !st && (
                  <div className="mt-4 flex flex-col gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/5 px-4 py-3">
                    <p className="text-sm text-zinc-300">
                      Approved and awaiting release. Anyone connected may
                      trigger the release — the escrow can only pay the
                      approved developer, {shortAddress(s.developer)}.
                    </p>
                    <div>
                      <button
                        type="button"
                        onClick={() => void onRelease(s)}
                        disabled={
                          reviewTxPending ||
                          walletStatus !== "connected" ||
                          isDisputed
                        }
                        className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                      >
                        {busyId === s.id && reviewTx.state.pending
                          ? "Working…"
                          : `Release ${formatGnot(bounty.budgetUgnot)} GNOT`}
                      </button>
                      {isDisputed && (
                        <p className="mt-2 text-xs text-amber-300">
                          Release is locked while the bounty is disputed.
                        </p>
                      )}
                    </div>
                  </div>
                )}

                {s.status === "approved" && st && (
                  <p className="mt-4 text-sm text-emerald-300">
                    Settled — {formatGnot(st.amountUgnot)} GNOT paid at block{" "}
                    {st.paidHeight}. A second release is refused on-chain.
                  </p>
                )}

                {s.status === "rejected" &&
                  address === s.developer &&
                  !disputes.some((d) => d.submissionId === s.id) && (
                    <div className="mt-4 flex flex-col gap-3 rounded-lg border border-amber-400/30 bg-amber-400/5 px-4 py-3">
                      <p className="text-sm text-zinc-300">
                        This submission was rejected. If the decision was
                        wrong, challenge it — opening a dispute locks the
                        bounty&apos;s settlement until the bounty owner
                        resolves it. A resolved dispute is final.
                      </p>
                      <label className="flex flex-col gap-1 text-sm">
                        <span className="font-medium text-zinc-200">
                          Why the rejection was wrong
                        </span>
                        <input
                          value={reasons[s.id] ?? ""}
                          onChange={(e) => setReason(s.id, e.target.value)}
                          placeholder="What the reviewer missed"
                          className={inputCls}
                          maxLength={1000}
                        />
                      </label>
                      <div>
                        <button
                          type="button"
                          onClick={() => void onOpenDispute(s)}
                          disabled={
                            reviewTxPending || walletStatus !== "connected"
                          }
                          className="rounded-lg border border-amber-400/50 px-5 py-2.5 font-medium text-amber-200 hover:bg-amber-400/10 disabled:opacity-60"
                        >
                          {busyId === s.id && reviewTx.state.pending ? "Working…" : "Open a dispute"}
                        </button>
                      </div>
                    </div>
                  )}

                {disputes
                  .filter(
                    (d) => d.submissionId === s.id && d.status === "open",
                  )
                  .map((d) => (
                    <div
                      key={d.id}
                      className="mt-4 flex flex-col gap-3 rounded-lg border border-amber-400/30 bg-amber-400/5 px-4 py-3"
                    >
                      <p className="text-sm text-zinc-200">
                        Dispute #{d.id} — opened by{" "}
                        <span className="font-mono" title={d.disputer}>
                          {shortAddress(d.disputer)}
                        </span>{" "}
                        at block {d.openedHeight}: “{d.reason}”
                      </p>
                      {isOwner ? (
                        <>
                          <label className="flex flex-col gap-1 text-sm">
                            <span className="font-medium text-zinc-200">
                              Your decision reason
                            </span>
                            <input
                              value={resolveReasons[d.id] ?? ""}
                              onChange={(e) =>
                                setResolveReasons((prev) => ({
                                  ...prev,
                                  [d.id]: e.target.value,
                                }))
                              }
                              placeholder="Why the rejection stands, or why it was wrong"
                              className={inputCls}
                              maxLength={1000}
                            />
                          </label>
                          <div className="flex flex-wrap gap-3">
                            <button
                              type="button"
                              onClick={() => void onResolveDispute(d, false)}
                              disabled={reviewTxPending}
                              className="rounded-lg border border-red-400/50 px-5 py-2.5 font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-60"
                            >
                              {busyId === s.id && reviewTx.state.pending
                                ? "Working…"
                                : "Uphold rejection"}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onResolveDispute(d, true)}
                              disabled={reviewTxPending}
                              className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                            >
                              {busyId === s.id && reviewTx.state.pending
                                ? "Working…"
                                : "Overturn — approve"}
                            </button>
                          </div>
                          <p className="text-xs text-zinc-500">
                            Upholding keeps the rejection and restores the
                            bounty; overturning approves the submission, and
                            its reward can then be released exactly once.
                          </p>
                        </>
                      ) : (
                        <p className="text-xs text-zinc-500">
                          Only the bounty owner can resolve this dispute.
                        </p>
                      )}
                    </div>
                  ))}

                {disputes
                  .filter(
                    (d) => d.submissionId === s.id && d.status !== "open",
                  )
                  .map((d) => (
                    <p
                      key={d.id}
                      className="mt-4 text-sm text-zinc-300"
                    >
                      Dispute #{d.id}{" "}
                      <span
                        className={
                          d.status === "overturned"
                            ? "font-medium text-emerald-400"
                            : "font-medium text-amber-300"
                        }
                      >
                        {d.status}
                      </span>{" "}
                      at block {d.resolvedHeight}: {d.resolution}
                    </p>
                  ))}
              </li>
            );
          })}
        </ul>
      )}

      {reviewTx.state.phase === "preflight" && reviewTx.state.summary && (
        <TxSummary
          summary={reviewTx.state.summary}
          onConfirm={() => void reviewTx.confirm()}
          onCancel={() => reviewTx.cancelPreflight()}
        />
      )}
      <TxStatusStepper
        state={reviewTx.state}
        onCheckStatus={() => void reviewTx.checkStatus()}
        onDismiss={() => reviewTx.reset()}
      />
      {actionError && (
        <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
          {actionError}
        </div>
      )}
      {actionMsg && (
        <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
          {actionMsg}
        </div>
      )}
      {txHash && (
        <div className="rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
          Transaction sent: <code className="break-all font-mono">{txHash}</code>
          <br />
          <span className="text-xs text-zinc-400">
            Look the hash up in the{" "}
            <a href={txRpcUrl(txHash)} target="_blank" rel="noreferrer" className="underline">
              public RPC tx lookup
            </a>
            .
          </span>
        </div>
      )}

      <p className="text-xs text-zinc-500">
        Live realm state ·{" "}
        <a href={realmWebUrl()} target="_blank" rel="noreferrer" className="font-mono text-emerald-400 underline">
          {REALM_PATH}
        </a>
      </p>

      <PhaseNotice text="Phase 6: disputes are live — a developer whose submission was rejected can challenge the decision from this page, which locks the bounty until the bounty owner resolves it. Upholding keeps the rejection; overturning approves the submission and makes its reward releasable exactly once. A resolved dispute is final." />
    </div>
  );
}
