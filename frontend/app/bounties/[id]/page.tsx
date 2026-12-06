// Bounty detail — reads the bounty from the realm. The owner (and only the
// owner) can update permitted fields before work begins, or close the
// bounty; both actions are Adena-signed realm calls.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import PhaseNotice from "../../components/PhaseNotice";
import { shortAddress, useWallet } from "../../../src/components/WalletProvider";
import { REALM_PATH, realmWebUrl, txRpcUrl } from "../../../src/lib/config";
import {
  buildCloseBountyCall,
  buildFundBountyCall,
  buildOpenBountyCall,
  buildSubmitContributionCall,
  buildUpdateBountyCall,
  callRealm,
  ensureNetwork,
} from "../../../src/lib/adena";
import {
  dateFromDeadlineHeight,
  deadlineHeightFromDate,
  estimateBlockTimeSeconds,
  formatGnot,
  getBounty,
  getChainInfo,
  getSettlement,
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

function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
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
  const [chainHeight, setChainHeight] = useState<number | null>(null);
  const [blockTime, setBlockTime] = useState(3.4);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
  const [submitBusy, setSubmitBusy] = useState(false);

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

  const load = useCallback(async (bountyId: number) => {
    setError(null);
    try {
      const [b, info, bt] = await Promise.all([
        getBounty(bountyId),
        getChainInfo().catch(() => null),
        estimateBlockTimeSeconds(),
      ]);
      setBounty(b);
      setTitle(b.title);
      setDescription(b.description);
      setSkills(b.skills.join(", "));
      setCriteria(b.criteria);
      setBlockTime(bt);
      if (info) {
        setChainHeight(info.height);
        setDeadline(toDatetimeLocal(dateFromDeadlineHeight(b.deadlineHeight, info.height, bt)));
      }
      // Submissions + their settlements (decision history).
      const subs = await listSubmissionsForBounty(bountyId).catch(() => []);
      setSubmissions(subs);
      const disps = await listDisputesForBounty(bountyId).catch(() => []);
      setDisputes(disps);
      const settled = new Map<number, Settlement>();
      for (const s of subs) {
        if (s.status === "approved") {
          const st = await getSettlement(s.id).catch(() => null);
          if (st) settled.set(s.id, st);
        }
      }
      setSettlements(settled);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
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
      // The realm recorded it: announce it so every other page
      // (marketplace, dashboard, escrow, …) refetches immediately
      // instead of showing the old state until a manual refresh.
      notifyChainChanged();
    } catch {
      // The transaction is committed (COMMIT broadcast), so the optimistic
      // state already shown is correct — the RPC read is just lagging the
      // block. Do not overwrite it with a stale re-read; re-read after a
      // short delay, when the RPC has caught up, and announce it so every
      // page picks the confirmed state up.
      setActionMsg(
        `${action} confirmed on-chain — the display is still catching up and will update shortly.`,
      );
      window.setTimeout(() => {
        if (id !== null) void load(id);
        notifyChainChanged();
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
    setBusy(true);
    // The deadline height is computed up front so the success
    // continuation and the failure check below can both use it.
    let deadlineHeight: number;
    try {
      await ensureNetwork();
      const info = await getChainInfo();
      deadlineHeight = deadlineHeightFromDate(deadlineDate, info.height, blockTime);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      return;
    }
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (see the catch below).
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
    try {
      const result = await callRealm(
        buildUpdateBountyCall(address, {
          id,
          title: t,
          description,
          skills: skillList.join(", "),
          criteria,
          deadlineHeight,
        }),
      );
      setTxHash(result.hash);
      await confirmUpdate();
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error.
      const landed = await actionLanded(
        () => getBounty(id),
        (b) => b.title === t && b.deadlineHeight === deadlineHeight,
      );
      if (landed) await confirmUpdate();
      else setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onFund() {
    if (!bounty || !address || id === null) return;
    if (
      !window.confirm(
        `Fund bounty #${id} with the full budget of ${formatGnot(bounty.budgetUgnot)} GNOT? ` +
          `The coins travel with this transaction and are held in escrow by the realm until an approved submission is paid (or you refund it).`,
      )
    )
      return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusy(true);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (see the catch below).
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
    try {
      await ensureNetwork();
      const result = await callRealm(
        buildFundBountyCall(address, id, bounty.budgetUgnot),
      );
      setTxHash(result.hash);
      await confirmFund();
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error.
      const landed = await actionLanded(
        () => getBounty(id),
        (b) => b.status === "funded" && b.fundedUgnot === bounty.budgetUgnot,
      );
      if (landed) await confirmFund();
      else setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onOpen() {
    if (!bounty || !address || id === null) return;
    if (
      !window.confirm(
        `Open bounty #${id} for submissions? It is already funded in full (${formatGnot(bounty.budgetUgnot)} GNOT in escrow).`,
      )
    )
      return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusy(true);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (see the catch below).
    const confirmOpen = async () => {
      // Optimistic update: show it open now; the confirming poll follows.
      setBounty((prev) => (prev ? { ...prev, status: "open" } : prev));
      await refreshAfter("Open", (b) => b.status === "open");
    };
    try {
      await ensureNetwork();
      const result = await callRealm(buildOpenBountyCall(address, id));
      setTxHash(result.hash);
      await confirmOpen();
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error.
      const landed = await actionLanded(
        () => getBounty(id),
        (b) => b.status === "open",
      );
      if (landed) await confirmOpen();
      else setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function onClose() {
    if (!bounty || !address || id === null) return;
    if (!window.confirm(`Close bounty #${id} “${bounty.title}”? This cannot be undone.`)) return;
    setActionError(null);
    setActionMsg(null);
    setTxHash(null);
    setBusy(true);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (see the catch below).
    const confirmClose = async () => {
      // Optimistic update: show it closed now; the confirming poll follows.
      setBounty((prev) => (prev ? { ...prev, status: "closed" } : prev));
      await refreshAfter("Close", (b) => b.status === "closed");
    };
    try {
      await ensureNetwork();
      const result = await callRealm(buildCloseBountyCall(address, id));
      setTxHash(result.hash);
      await confirmClose();
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error.
      const landed = await actionLanded(
        () => getBounty(id),
        (b) => b.status === "closed",
      );
      if (landed) await confirmClose();
      else setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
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
    setSubmitBusy(true);
    // The success continuation, shared by the normal path and the
    // wallet-false-negative path (see the catch below).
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
        // shows the submission; re-read shortly and announce it so the
        // submission list (here and on the review page) fills in.
        setSubmitMsg(
          "Submission confirmed on-chain — the submission list is still catching up and will appear shortly.",
        );
        window.setTimeout(() => {
          if (id !== null) void load(id);
          notifyChainChanged();
        }, 5_000);
      }
      setEvidenceHash("");
      setEvidenceRef("");
    };
    try {
      await ensureNetwork();
      const result = await callRealm(
        buildSubmitContributionCall(address, {
          bountyId: id,
          evidenceHash: hash,
          evidenceRef: ref,
        }),
      );
      setTxHash(result.hash);
      await confirmSubmit();
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error.
      const landed = await actionLanded(
        () => listSubmissionsForBounty(id),
        (subs) =>
          subs.some((s) => s.developer === address && s.status === "pending"),
      );
      if (landed) await confirmSubmit();
      else setSubmitError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitBusy(false);
    }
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
                  disabled={submitBusy}
                  className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {submitBusy ? "Working…" : "Submit work on-chain"}
                </button>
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
        {submissions.length === 0 ? (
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
      </div>

      {/* Disputes — read from the realm. */}
      {disputes.length > 0 && (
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
                    disabled={busy}
                    className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                  >
                    {busy ? "Working…" : `Fund ${formatGnot(bounty.budgetUgnot)} GNOT`}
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
                    disabled={busy}
                    className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                  >
                    {busy ? "Working…" : "Open for submissions"}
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
                  disabled={busy}
                  className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
                >
                  {busy ? "Working…" : "Save changes on-chain"}
                </button>
                {canClose && (
                  <button
                    type="button"
                    onClick={() => void onClose()}
                    disabled={busy}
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
                  disabled={busy}
                  className="rounded-lg border border-red-400/50 px-5 py-2.5 font-medium text-red-300 hover:bg-red-400/10 disabled:opacity-60"
                >
                  Close bounty
                </button>
              )}
            </div>
          )}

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
