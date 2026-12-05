// Bounty detail — reads the bounty from the realm. The owner (and only the
// owner) can update permitted fields before work begins, or close the
// bounty; both actions are Adena-signed realm calls.
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import PhaseNotice from "../../components/PhaseNotice";
import { shortAddress, useWallet } from "../../../src/components/WalletProvider";
import { TX_INDEXER_URL, REALM_PATH, realmWebUrl } from "../../../src/lib/config";
import {
  buildCloseBountyCall,
  buildFundBountyCall,
  buildOpenBountyCall,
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
  pollUntil,
  type Bounty,
} from "../../../src/lib/gno";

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

  // Update form state (prefilled once the bounty loads).
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");
  const [criteria, setCriteria] = useState("");
  const [deadline, setDeadline] = useState("");

  useEffect(() => {
    void params.then((p) => setId(Number(p.id)));
  }, [params]);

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
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    if (id !== null && Number.isInteger(id) && id > 0) void load(id);
    else if (id !== null) setError("Invalid bounty ID.");
  }, [id, load]);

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
    } catch {
      setActionMsg(`${action} sent — the page may need a refresh to show it.`);
      void load(id);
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
    const deadlineDate = new Date(deadline);
    if (Number.isNaN(deadlineDate.getTime())) return setActionError("Deadline is not a valid date.");
    if (deadlineDate.getTime() - Date.now() < 60 * 60 * 1000) {
      return setActionError("Deadline must be at least 1 hour in the future.");
    }
    setBusy(true);
    try {
      await ensureNetwork();
      const info = await getChainInfo();
      const deadlineHeight = deadlineHeightFromDate(deadlineDate, info.height, blockTime);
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
      await refreshAfter("Update", (b) => b.title === t && b.deadlineHeight === deadlineHeight);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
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
    try {
      await ensureNetwork();
      const result = await callRealm(
        buildFundBountyCall(address, id, bounty.budgetUgnot),
      );
      setTxHash(result.hash);
      await refreshAfter(
        "Fund",
        (b) => b.status === "funded" && b.fundedUgnot === bounty.budgetUgnot,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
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
    try {
      await ensureNetwork();
      const result = await callRealm(buildOpenBountyCall(address, id));
      setTxHash(result.hash);
      await refreshAfter("Open", (b) => b.status === "open");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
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
    try {
      await ensureNetwork();
      const result = await callRealm(buildCloseBountyCall(address, id));
      setTxHash(result.hash);
      await refreshAfter("Close", (b) => b.status === "closed");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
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
            <p className="mt-2 text-sm text-zinc-400">
              Submission with an evidence link or content hash opens in Phase
              4.
            </p>
          </div>
        </div>
      </div>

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
                <span className="font-medium text-zinc-200">Skills (comma separated)</span>
                <input value={skills} onChange={(e) => setSkills(e.target.value)} className={inputCls} />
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
                <a href={TX_INDEXER_URL} target="_blank" rel="noreferrer" className="underline">
                  Onyx tx indexer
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

      <PhaseNotice text="Phase 3: funding and escrow are live — the owner funds the full budget (held in escrow by the realm), opens the bounty, and the reward releases once to an approved submission. Submissions and review land in Phase 4." />
    </div>
  );
}
