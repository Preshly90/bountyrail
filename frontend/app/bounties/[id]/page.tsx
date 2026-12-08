// Bounty detail — reads the bounty from the realm. The owner (and only the
// owner) can update permitted fields before work begins, or close the
// bounty; both actions are Adena-signed realm calls.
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
  buildCloseBountyCall,
  buildFundBountyCall,
  buildOpenBountyCall,
  buildSubmitContributionCall,
  buildUpdateBountyCall,
} from "../../../src/lib/adena";
import { parseUgnotAmount } from "../../../src/lib/amount";
import {
  createLoadEpoch,
  dateFromDeadlineHeight,
  deadlineHeightFromDate,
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

function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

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

export default function BountyDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { address, status: walletStatus } = useWallet();
  const [id, setId] = useState<number | null>(null);
  const [bounty, setBounty] = useState<Bounty | null>(null);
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
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  // Shared transaction UX (blueprint §4) for the owner actions
  // (update / fund / open / close): preflight summary, the five tx
  // states, duplicate-submission guard, never a blind resubmit.
  const ownerTx = useRealmCall();
  const ownerTxPending =
    ownerTx.state.pending || ownerTx.state.phase === "preflight";

  // Submission form + submissions list.
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [settlements, setSettlements] = useState<Map<number, Settlement>>(new Map());
  const [evidenceHash, setEvidenceHash] = useState("");
  const [evidenceRef, setEvidenceRef] = useState("");
  const [hashingFile, setHashingFile] = useState(false);
  const [hashFileName, setHashFileName] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitMsg, setSubmitMsg] = useState<string | null>(null);
  // Shared transaction UX (blueprint §4) for the submission form —
  // a separate instance from the owner actions, so each surface shows
  // its own preflight summary and tx status.
  const submitTx = useRealmCall();
  const submitTxPending =
    submitTx.state.pending || submitTx.state.phase === "preflight";

  // Update form state (prefilled once the bounty loads).
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");
  const [criteria, setCriteria] = useState("");
  const [deadline, setDeadline] = useState("");

  useEffect(() => {
    void params.then((p) => setId(Number(p.id)));
  }, [params]);

  // Re-read whenever any on-chain change is announced (e.g. a fund, open
  // or release performed on another page), so this page never shows stale
  // state after a wallet-approved step.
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
      setTitle(b.title);
      setDescription(b.description);
      setSkills(b.skills.join(", "));
      setCriteria(b.criteria);
      setBlockTime(bt);
      if (info) {
        setChainHeight(info.height);
        setDeadline(toDatetimeLocal(dateFromDeadlineHeight(b.deadlineHeight, info.height, bt)));
      }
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

  const isOwner = !!address && !!bounty && address === bounty.owner;
  const canUpdate =
    isOwner && !!bounty && (bounty.status === "draft" || bounty.status === "funded");
  const canFund = isOwner && !!bounty && bounty.status === "draft";
  const canOpen = isOwner && !!bounty && bounty.status === "funded";
  const canClose =
    isOwner &&
    !!bounty &&
    bounty.status !== "paid" &&
    bounty.status !== "closed";

  async function refreshAfter(action: string, check: (b: Bounty) => boolean) {
    if (id === null) return;
    setActionMsg(`${action} sent — waiting for the realm to record it…`);
    try {
      const updated = await pollUntil(() => getBounty(id), check, {
        timeoutMs: 45_000,
        intervalMs: 2_000,
      });
      setBounty(updated);
      setActionMsg(`${action} confirmed on-chain.`);
      // Re-read everything (submissions, disputes, settlements) with the
      // same error discipline as the initial load, then announce it so
      // every other page (marketplace, dashboard, escrow, …) refetches
      // immediately — but only once that re-read has confirmed the new
      // state, never right after broadcast.
      const ok = await load(id);
      if (ok) notifyChainChanged();
    } catch {
      // The transaction is committed (COMMIT broadcast), so the optimistic
      // state already shown is correct — the RPC read is just lagging the
      // block. Do not overwrite it with a stale re-read; re-read after a
      // short delay, when the RPC has caught up, and announce it only
      // once that re-read has confirmed the new state.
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

  async function onUpdate(e: React.FormEvent) {
    e.preventDefault();
    if (!bounty || !address || id === null) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    const t = title.trim();
    if (!t) return setActionError("Title is required.");
    if (t.length > 200) return setActionError("Title must be at most 200 characters.");
    if (description.length > 5000) return setActionError("Description must be at most 5000 characters.");
    if (criteria.length > 5000) return setActionError("Acceptance criteria must be at most 5000 characters.");
    const skillList = skills.split(",").map((s) => s.trim()).filter(Boolean);
    if (skillList.join(", ").length > 500) return setActionError("Skills must be at most 500 characters in total.");
    const deadlineDate = new Date(deadline);
    if (Number.isNaN(deadlineDate.getTime())) return setActionError("Deadline is not a valid date.");
    if (deadlineDate.getTime() - Date.now() < 60 * 60 * 1000) {
      return setActionError("Deadline must be at least 1 hour in the future.");
    }
    // The deadline height is computed up front so the preflight
    // summary and the verifying read below can both use it.
    let deadlineHeight: number;
    try {
      const info = await getChainInfo();
      deadlineHeight = deadlineHeightFromDate(deadlineDate, info.height, blockTime);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      return;
    }
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the update landed).
    const confirmUpdate = async () => {
      // Optimistic update: the transaction is committed, so show the new
      // values immediately instead of waiting for the RPC read to catch
      // up; refreshAfter then replaces them with the confirmed state.
      setBounty((prev) =>
        prev
          ? {
              ...prev,
              title: t,
              description,
              skills: skillList,
              criteria,
              deadlineHeight,
            }
          : prev,
      );
      await refreshAfter("Update", (b) => b.title === t && b.deadlineHeight === deadlineHeight);
    };
    // Preflight: the user confirms this summary before anything is
    // signed. The hook re-verifies the live account, signs, and only
    // reports success once the realm has recorded the new values.
    ownerTx.begin(
      buildTxSummary({
        action: `Update bounty #${id}`,
        functionName: "UpdateBounty",
        irreversibilityNote:
          "Updates are recorded on-chain. The new title, description, skills, criteria and deadline replace the old ones.",
      }),
      {
        buildMessage: (caller) =>
          buildUpdateBountyCall(caller, {
            id,
            title: t,
            description,
            skills: skillList.join(", "),
            criteria,
            deadlineHeight,
          }),
        verifyLanded: () =>
          actionLanded(
            () => getBounty(id),
            (b) => b.title === t && b.deadlineHeight === deadlineHeight,
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmUpdate,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onFund() {
    if (!bounty || !address || id === null) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    // Shared amount validation: the budget travels with the call as
    // coins, so a malformed amount must fail here, not on-chain.
    let budgetUgnot: number;
    try {
      budgetUgnot = parseUgnotAmount(bounty.budgetUgnot);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      return;
    }
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the bounty is funded).
    const confirmFund = async () => {
      // Optimistic update: the escrow is funded as soon as the wallet
      // approves — show it now, confirm from the chain after.
      setBounty((prev) =>
        prev ? { ...prev, status: "funded", fundedUgnot: prev.budgetUgnot } : prev,
      );
      await refreshAfter(
        "Fund",
        (b) => b.status === "funded" && b.fundedUgnot === bounty.budgetUgnot,
      );
    };
    // Preflight replaces the old window.confirm: the user confirms the
    // amount and the escrow terms before anything is signed.
    ownerTx.begin(
      buildTxSummary({
        action: `Fund bounty #${id}`,
        functionName: "FundBounty",
        amountUgnot: budgetUgnot,
        recipient: "BountyRail realm escrow",
        irreversibilityNote: `The full budget of ${formatGnot(budgetUgnot)} GNOT travels with this transaction and is held in escrow by the realm until an approved submission is paid (or you refund it).`,
      }),
      {
        buildMessage: (caller) =>
          buildFundBountyCall(caller, id, budgetUgnot),
        verifyLanded: () =>
          actionLanded(
            () => getBounty(id),
            (b) => b.status === "funded" && b.fundedUgnot === bounty.budgetUgnot,
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmFund,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onOpen() {
    if (!bounty || !address || id === null) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the bounty is open).
    const confirmOpen = async () => {
      // Optimistic update: show it open now; the confirming poll follows.
      setBounty((prev) => (prev ? { ...prev, status: "open" } : prev));
      await refreshAfter("Open", (b) => b.status === "open");
    };
    // Preflight replaces the old window.confirm.
    ownerTx.begin(
      buildTxSummary({
        action: `Open bounty #${id} for submissions`,
        functionName: "OpenBounty",
        amountUgnot: bounty.budgetUgnot,
        recipient: "BountyRail realm escrow",
        irreversibilityNote: `It is already funded in full (${formatGnot(bounty.budgetUgnot)} GNOT in escrow). Opening is recorded on-chain.`,
      }),
      {
        buildMessage: (caller) => buildOpenBountyCall(caller, id),
        verifyLanded: () =>
          actionLanded(
            () => getBounty(id),
            (b) => b.status === "open",
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmOpen,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  async function onClose() {
    if (!bounty || !address || id === null) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the bounty is closed).
    const confirmClose = async () => {
      // Optimistic update: show it closed now; the confirming poll follows.
      setBounty((prev) => (prev ? { ...prev, status: "closed" } : prev));
      await refreshAfter("Close", (b) => b.status === "closed");
    };
    // Preflight replaces the old window.confirm.
    ownerTx.begin(
      buildTxSummary({
        action: `Close bounty #${id}`,
        functionName: "CloseBounty",
        irreversibilityNote: "Closing a bounty cannot be undone.",
      }),
      {
        buildMessage: (caller) => buildCloseBountyCall(caller, id),
        verifyLanded: () =>
          actionLanded(
            () => getBounty(id),
            (b) => b.status === "closed",
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmClose,
        onFailed: (msg) => setActionError(msg),
        onUnknown: (msg) => setActionMsg(msg),
      },
    );
  }

  const canSubmit =
    !!address &&
    !!bounty &&
    (bounty.status === "open" || bounty.status === "submitted");

  // Hash an evidence file locally (Web Crypto SHA-256) and record the hash
  // on-chain. The file itself is NOT uploaded anywhere in this MVP — the
  // hash is the verifiable claim, and the submitter keeps the original so
  // anyone can re-hash it and check the match. Full IPFS upload (pinning)
  // is a named follow-up in the README: no pinning service or key is
  // available from this sandbox, and faking an upload would be worse
  // than saying so.
  async function onEvidenceFile(file: File | undefined) {
    if (!file) return;
    setHashingFile(true);
    setSubmitError(null);
    try {
      const buf = await file.arrayBuffer();
      const digest = await crypto.subtle.digest("SHA-256", buf);
      const hex = [...new Uint8Array(digest)]
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      setEvidenceHash(`sha256:${hex}`);
      setHashFileName(file.name);
    } catch (err) {
      setSubmitError(
        `Could not hash the file: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setHashingFile(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!bounty || !address || id === null) return;
    const hash = evidenceHash.trim();
    const ref = evidenceRef.trim();
    if (!hash && !ref) {
      return setSubmitError("Provide an evidence content hash, a link, or both.");
    }
    if (hash.length > 200) {
      return setSubmitError("Evidence hash must be at most 200 characters.");
    }
    if (ref.length > 500) {
      return setSubmitError("Evidence link must be at most 500 characters.");
    }
    setSubmitError(null);
    setSubmitMsg(null);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (the hook runs it only once the
    // verifying read has proved the submission landed).
    const confirmSubmit = async () => {
      setSubmitMsg("Submission sent — waiting for the realm to record it…");
      // Optimistic update: an open bounty moves to "submitted" as soon as
      // work is submitted — show that now; the poll below adds the new
      // submission itself once the RPC read catches up.
      setBounty((prev) =>
        prev && prev.status === "open" ? { ...prev, status: "submitted" } : prev,
      );
      try {
        const updated = await pollUntil(
          () => listSubmissionsForBounty(id),
          (subs) =>
            subs.some((s) => s.developer === address && s.status === "pending"),
          { timeoutMs: 45_000, intervalMs: 2_000 },
        );
        setSubmissions(updated);
        setSubmitMsg("Submission confirmed on-chain.");
        notifyChainChanged();
      } catch {
        // Committed, RPC lagging: the optimistic bounty status already
        // shows the submission; re-read shortly and announce it only once
        // that re-read has confirmed the new state, so the submission
        // list (here and on the review page) fills in from confirmed data.
        setSubmitMsg(
          "Submission confirmed on-chain — the submission list is still catching up and will appear shortly.",
        );
        window.setTimeout(() => {
          if (id === null) return;
          void load(id).then((ok) => {
            if (ok) notifyChainChanged();
          });
        }, 5_000);
      }
      setEvidenceHash("");
      setEvidenceRef("");
    };
    // Preflight: the user confirms the submission before signing.
    submitTx.begin(
      buildTxSummary({
        action: `Submit work on bounty #${id}`,
        functionName: "SubmitContribution",
        irreversibilityNote:
          "Your submission is recorded on-chain with its evidence. One live submission per developer per bounty — a rejected submission can be resubmitted with corrected work.",
      }),
      {
        buildMessage: (caller) =>
          buildSubmitContributionCall(caller, {
            bountyId: id,
            evidenceHash: hash,
            evidenceRef: ref,
          }),
        verifyLanded: () =>
          actionLanded(
            () => listSubmissionsForBounty(id),
            (subs) =>
              subs.some((s) => s.developer === address && s.status === "pending"),
            { timeoutMs: 45_000, intervalMs: 2_000 },
          ),
        onBroadcast: (hash) => setTxHash(hash),
        onConfirmed: confirmSubmit,
        onFailed: (msg) => setSubmitError(msg),
        onUnknown: (msg) => setSubmitMsg(msg),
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
          <div className="mt-2 h-4 w-1/2 rounded bg-zinc-800" />
        </div>
      </div>
    );
  }

  const deadlineDate =
    chainHeight !== null
      ? dateFromDeadlineHeight(bounty.deadlineHeight, chainHeight, blockTime)
      : null;

  const failedSections = [
    sectionErrors.submissions ? "submissions" : null,
    sectionErrors.disputes ? "disputes" : null,
    sectionErrors.settlements ? "settlements" : null,
  ].filter((x): x is string => x !== null);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link href="/bounties" className="text-sm text-emerald-400 underline">
          ← Back to marketplace
        </Link>
        <h1 className="mt-2 text-3xl font-bold">
          {bounty.title}{" "}
          <span className="font-mono text-lg text-zinc-400">#{bounty.id}</span>
        </h1>
        <p className="mt-1 text-zinc-400">
          Status: <span className="font-medium text-zinc-200">{bounty.status}</span>
          {deadlineDate
            ? ` · deadline ${deadlineDate.toLocaleString()} (block ${bounty.deadlineHeight})`
            : ` · deadline block ${bounty.deadlineHeight}`}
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

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-2">
          <h2 className="font-semibold">About this bounty</h2>
          <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
            {bounty.description}
          </p>
          <h3 className="mt-5 font-semibold">Acceptance criteria</h3>
          <p className="mt-2 whitespace-pre-wrap text-sm text-zinc-300">
            {bounty.criteria}
          </p>
          <h3 className="mt-5 font-semibold">Skills</h3>
          <div className="mt-2 flex flex-wrap gap-2">
            {bounty.skills.map((s) => (
              <span key={s} className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                {s}
              </span>
            ))}
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-zinc-500">Owner</dt>
              <dd className="font-mono text-zinc-200" title={bounty.owner}>
                {shortAddress(bounty.owner)}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Reviewer</dt>
              <dd className="font-mono text-zinc-200" title={bounty.reviewer}>
                {shortAddress(bounty.reviewer)}
              </dd>
            </div>
            <div>
              <dt className="text-zinc-500">Created</dt>
              <dd className="text-zinc-200">block {bounty.createdHeight}</dd>
            </div>
            <div>
              <dt className="text-zinc-500">Funded amount</dt>
              <dd className="text-zinc-200">{formatGnot(bounty.fundedUgnot)} GNOT</dd>
            </div>
          </dl>
        </div>

        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">Reward &amp; funding</h2>
            <p className="mt-2 text-2xl font-bold text-emerald-400">
              {formatGnot(bounty.budgetUgnot)} GNOT
            </p>
            <p className="mt-1 text-sm text-zinc-400">
              Budget · funded {formatGnot(bounty.fundedUgnot)} GNOT so far.{" "}
              {bounty.status === "draft"
                ? "Not funded yet — the owner funds the full budget to open this bounty."
                : bounty.status === "funded"
                  ? "Funded in full — the reward is held in escrow by the realm until it opens."
                  : "Funded in full — the reward is held in escrow by the realm until an approved submission is paid, once."}
            </p>
            <Link
              href={`/review/${bounty.id}`}
              className="mt-4 inline-block rounded-lg border border-zinc-700 px-4 py-2 text-sm font-medium hover:bg-zinc-800"
            >
              Review submissions
            </Link>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">Submit work</h2>
            {canSubmit ? (
              <form onSubmit={onSubmit} className="mt-3 flex flex-col gap-3">
                <p className="text-sm text-zinc-400">
                  Submit your work with an evidence content hash (IPFS CID or
                  sha256) and/or a link. At least one is required; both are
                  recorded on-chain. One live submission per developer per
                  bounty — a rejected submission can be resubmitted with
                  corrected work. You can also pick a file below: its SHA-256
                  is computed in your browser and filled in as the hash. The
                  file itself is not uploaded anywhere — keep the original so
                  anyone can verify the hash matches.
                </p>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-zinc-200">Evidence content hash</span>
                  <input
                    value={evidenceHash}
                    onChange={(e) => setEvidenceHash(e.target.value)}
                    placeholder="bafy… or sha256 hex"
                    className={inputCls}
                    maxLength={200}
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-zinc-200">
                    Or hash a file instead
                  </span>
                  <input
                    type="file"
                    onChange={(e) =>
                      void onEvidenceFile(e.target.files?.[0])
                    }
                    disabled={hashingFile}
                    className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm text-zinc-300 file:mr-3 file:rounded-md file:border-0 file:bg-emerald-500 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-emerald-950"
                  />
                  <span className="text-xs text-zinc-500">
                    {hashingFile
                      ? "Hashing…"
                      : hashFileName
                        ? `Hashed ${hashFileName} — the sha256 above is recorded on-chain, the file stays with you.`
                        : "SHA-256 is computed locally in your browser."}
                  </span>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium text-zinc-200">Evidence link</span>
                  <input
                    value={evidenceRef}
                    onChange={(e) => setEvidenceRef(e.target.value)}
                    placeholder="https://… (pull request, repo, demo)"
                    className={inputCls}
                    maxLength={500}
                  />
                </label>
                <button
                  type="submit"
                  disabled={submitTxPending}
                  className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {submitTx.state.pending ? "Working…" : "Submit work on-chain"}
                </button>
                {submitTx.state.phase === "preflight" && submitTx.state.summary && (
                  <TxSummary
                    summary={submitTx.state.summary}
                    onConfirm={() => void submitTx.confirm()}
                    onCancel={() => submitTx.cancelPreflight()}
                  />
                )}
                <TxStatusStepper
                  state={submitTx.state}
                  onCheckStatus={() => void submitTx.checkStatus()}
                  onDismiss={() => submitTx.reset()}
                />
                {submitError && (
                  <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
                    {submitError}
                  </div>
                )}
                {submitMsg && (
                  <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
                    {submitMsg}
                  </div>
                )}
              </form>
            ) : (
              <p className="mt-2 text-sm text-zinc-400">
                {!address
                  ? "Connect a wallet (Adena) to submit work on this bounty."
                  : bounty.status === "open" || bounty.status === "submitted"
                    ? "This bounty is not accepting submissions right now."
                    : `This bounty is ${bounty.status} and is not open for submissions.`}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Submissions & decision history — read from the realm. */}
      {failedSections.length > 0 && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Some on-chain data could not be loaded ({failedSections.join(", ")}).
          What is shown below may be incomplete — a section that failed to
          load is not the same as an empty one.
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
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-semibold">Submissions &amp; decisions</h2>
          <Link
            href={`/review/${bounty.id}`}
            className="text-sm text-emerald-400 underline"
          >
            Review submissions →
          </Link>
        </div>
        {sectionErrors.submissions ? (
          <div className="mt-2 rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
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
          <p className="mt-2 text-sm text-zinc-400">
            No submissions yet. When a developer submits work, it appears
            here with its evidence, status and the reviewer&apos;s decision.
          </p>
        ) : (
          <ul className="mt-3 flex flex-col gap-3">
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
              return (
                <li
                  key={s.id}
                  className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 text-sm"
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
                  <dl className="mt-2 flex flex-col gap-1 text-zinc-400">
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
                </li>
              );
            })}
          </ul>
        )}
        {sectionErrors.settlements && (
          <p className="mt-3 text-sm text-amber-300">
            Settlement records could not be loaded:{" "}
            {sectionErrors.settlements} — an approved submission shown
            without a payment may already be paid.
          </p>
        )}
      </div>

      {/* Disputes — read from the realm. */}
      {sectionErrors.disputes ? (
        <div className="rounded-xl border border-red-400/40 bg-red-400/10 p-5">
          <h2 className="font-semibold">Disputes</h2>
          <p className="mt-2 text-sm text-red-200">
            Could not load disputes: {sectionErrors.disputes}
          </p>
          <button
            type="button"
            onClick={retryLoad}
            disabled={loading}
            className="mt-3 rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
          >
            {loading ? "Retrying…" : "Retry"}
          </button>
        </div>
      ) : (
        disputes.length > 0 && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h2 className="font-semibold">Disputes</h2>
          <ul className="mt-3 flex flex-col gap-3">
            {disputes.map((d) => (
              <li
                key={d.id}
                className="rounded-lg border border-zinc-800 bg-zinc-900 p-4 text-sm"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium text-zinc-200">
                    Dispute #{d.id} · submission #{d.submissionId} ·{" "}
                    <span className="font-mono" title={d.disputer}>
                      {shortAddress(d.disputer)}
                    </span>
                  </span>
                  <span
                    className={
                      d.status === "overturned"
                        ? "font-medium text-emerald-400"
                        : d.status === "upheld"
                          ? "font-medium text-amber-300"
                          : "font-medium text-amber-300"
                    }
                  >
                    {d.status}
                  </span>
                </div>
                <p className="mt-2 text-zinc-400">
                  “{d.reason}” — opened at block {d.openedHeight}
                </p>
                {d.resolution && (
                  <p className="mt-1 text-zinc-300">
                    Decision: {d.resolution}
                    {d.resolvedHeight > 0 && ` (block ${d.resolvedHeight})`}
                  </p>
                )}
                {d.status === "open" && (
                  <p className="mt-1 text-xs text-amber-300">
                    Open — settlement is locked until the bounty owner resolves
                    it on the{" "}
                    <Link
                      href={`/review/${bounty.id}`}
                      className="underline"
                    >
                      review page
                    </Link>
                    .
                  </p>
                )}
              </li>
            ))}
          </ul>
        </div>
        )
      )}

      {/* Owner actions */}
      {isOwner && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h2 className="font-semibold">Owner actions</h2>
          <p className="mt-1 text-sm text-zinc-400">
            You own this bounty. Updates are allowed only before work begins;
            closing is refused while a submission is pending or escrow is held.
          </p>

          {(canFund || canOpen) && (
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-emerald-400/30 bg-emerald-400/5 px-4 py-3">
              {canFund ? (
                <>
                  <p className="text-sm text-zinc-300">
                    This bounty is a draft. Fund it with the full budget of{" "}
                    <span className="font-medium text-emerald-300">
                      {formatGnot(bounty.budgetUgnot)} GNOT
                    </span>{" "}
                    — the coins are held in escrow by the realm.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onFund()}
                    disabled={ownerTxPending}
                    className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                  >
                    {ownerTx.state.pending ? "Working…" : `Fund ${formatGnot(bounty.budgetUgnot)} GNOT`}
                  </button>
                </>
              ) : (
                <>
                  <p className="text-sm text-zinc-300">
                    Funded in full ({formatGnot(bounty.fundedUgnot)} GNOT in
                    escrow). Open it to accept submissions.
                  </p>
                  <button
                    type="button"
                    onClick={() => void onOpen()}
                    disabled={ownerTxPending}
                    className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                  >
                    {ownerTx.state.pending ? "Working…" : "Open for submissions"}
                  </button>
                </>
              )}
            </div>
          )}
          {canUpdate ? (
            <form onSubmit={onUpdate} className="mt-4 flex max-w-2xl flex-col gap-4">
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-zinc-200">Title</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} className={inputCls} maxLength={200} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-zinc-200">Description</span>
                <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} className={inputCls} maxLength={5000} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="flex items-baseline justify-between">
                  <span className="font-medium text-zinc-200">Skills (comma separated)</span>
                  <span className="text-xs text-zinc-500">{skills.length}/500</span>
                </span>
                <input value={skills} onChange={(e) => setSkills(e.target.value)} className={inputCls} maxLength={500} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-zinc-200">Acceptance criteria</span>
                <textarea rows={3} value={criteria} onChange={(e) => setCriteria(e.target.value)} className={inputCls} maxLength={5000} />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="font-medium text-zinc-200">Deadline</span>
                <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputCls} />
              </label>
              <div className="flex flex-wrap gap-3">
                <button
                  type="submit"
                  disabled={ownerTxPending}
                  className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {ownerTx.state.pending ? "Working…" : "Save changes on-chain"}
                </button>
                {canClose && (
                  <button
                    type="button"
                    onClick={() => void onClose()}
                    disabled={ownerTxPending}
                    className="rounded-lg border border-red-400/50 px-5 py-2.5 font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-60"
                  >
                    Close bounty
                  </button>
                )}
              </div>
            </form>
          ) : (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <p className="text-sm text-zinc-400">
                {bounty.status === "closed" || bounty.status === "paid"
                  ? `This bounty is ${bounty.status} and can no longer be updated.`
                  : "This bounty can no longer be updated — work has begun or its status does not allow edits."}
              </p>
              {canClose && (
                <button
                  type="button"
                  onClick={() => void onClose()}
                  disabled={ownerTxPending}
                  className="rounded-lg border border-red-400/50 px-5 py-2.5 font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-60"
                >
                  Close bounty
                </button>
              )}
            </div>
          )}

          {ownerTx.state.phase === "preflight" && ownerTx.state.summary && (
            <TxSummary
              summary={ownerTx.state.summary}
              onConfirm={() => void ownerTx.confirm()}
              onCancel={() => ownerTx.cancelPreflight()}
            />
          )}
          <TxStatusStepper
            state={ownerTx.state}
            onCheckStatus={() => void ownerTx.checkStatus()}
            onDismiss={() => ownerTx.reset()}
          />
          {actionError && (
            <div className="mt-4 rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
              {actionError}
            </div>
          )}
          {actionMsg && (
            <div className="mt-4 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
              {actionMsg}
            </div>
          )}
          {txHash && (
            <div className="mt-4 rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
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
        </div>
      )}

      {walletStatus === "connected" && !isOwner && (
        <p className="text-sm text-zinc-500">
          You are connected as {address ? shortAddress(address) : "…"} — only
          the bounty owner can update or close this bounty.
        </p>
      )}

      <p className="text-xs text-zinc-500">
        Live realm state ·{" "}
        <a href={realmWebUrl()} target="_blank" rel="noreferrer" className="font-mono text-emerald-400 underline">
          {REALM_PATH}
        </a>
      </p>

      <PhaseNotice text="Phase 6: disputes are live — a developer whose submission was rejected can challenge the decision from the review page, which locks the bounty until the bounty owner resolves it. Upholding keeps the rejection; overturning approves the submission and makes its reward releasable exactly once. A resolved dispute is final." />
    </div>
  );
}
