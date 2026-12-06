// Create a bounty — writes to the realm through the Adena wallet.
// The form collects human values (GNOT, calendar date); the submit handler
// converts them to the realm's units (ugnot, block height) and sends a
// CreateBounty MsgCall. The realm validates everything again on-chain.
"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import PhaseNotice from "../../components/PhaseNotice";
import { BountyPreview, HowItWorks } from "./CreateAside";
import { useWallet } from "../../../src/components/WalletProvider";
import { txRpcUrl } from "../../../src/lib/config";
import {
  buildCreateBountyCall,
  callRealm,
  ensureNetwork,
} from "../../../src/lib/adena";
import {
  deadlineHeightFromDate,
  estimateBlockTimeSeconds,
  getBountyCount,
  getChainInfo,
  gnotToUgnot,
  pollUntil,
  actionLanded,
} from "../../../src/lib/gno";
import { notifyChainChanged } from "../../../src/lib/chainRefresh";

const REVIEWER_RE = /^g1[0-9a-z]{38}$/;

function defaultDeadlineValue(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function CreateBountyPage() {
  const router = useRouter();
  const { address, status: walletStatus, connect } = useWallet();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [skills, setSkills] = useState("");
  const [budget, setBudget] = useState("");
  const [deadline, setDeadline] = useState("");
  // The default deadline (tomorrow) is set after mount: reading Date.now()
  // during render would break the production prerender of this client page.
  // Scheduled as a microtask so the effect itself sets no state
  // (react-hooks/set-state-in-effect).
  useEffect(() => {
    void Promise.resolve().then(() => setDeadline(defaultDeadlineValue()));
  }, []);
  const [criteria, setCriteria] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setTxHash(null);
    if (walletStatus !== "connected" || !address) {
      setError("Connect your Adena wallet first — the bounty owner is your wallet address.");
      return;
    }
    const t = title.trim();
    if (!t) return setError("Title is required.");
    if (t.length > 200) return setError("Title must be at most 200 characters.");
    if (description.length > 5000) return setError("Description must be at most 5000 characters.");
    if (criteria.length > 5000) return setError("Acceptance criteria must be at most 5000 characters.");
    const skillList = skills.split(",").map((s) => s.trim()).filter(Boolean);
    if (skillList.length === 0) return setError("Add at least one skill.");
    if (skillList.join(", ").length > 500) return setError("Skills must be at most 500 characters in total.");
    const budgetGnot = Number(budget);
    if (!Number.isFinite(budgetGnot) || budgetGnot <= 0) {
      return setError("Budget must be a positive number of GNOT.");
    }
    let budgetUgnot: number;
    try {
      budgetUgnot = gnotToUgnot(budgetGnot);
    } catch (err) {
      return setError(err instanceof Error ? err.message : "Invalid budget.");
    }
    if (!REVIEWER_RE.test(reviewer.trim())) {
      return setError("Reviewer must be a valid g1 address (g1 followed by 38 lowercase letters/digits).");
    }
    const deadlineDate = new Date(deadline);
    if (Number.isNaN(deadlineDate.getTime())) return setError("Deadline is not a valid date.");
    if (deadlineDate.getTime() - Date.now() < 60 * 60 * 1000) {
      return setError("Deadline must be at least 1 hour in the future.");
    }

    setBusy(true);
    // The pre-call count, read up front so the failure check below can
    // tell whether the bounty was created despite a wallet error.
    let before = 0;
    try {
      await ensureNetwork();
      setProgress("Reading the current block height…");
      const [info, blockTime] = await Promise.all([
        getChainInfo(),
        estimateBlockTimeSeconds(),
      ]);
      const deadlineHeight = deadlineHeightFromDate(
        deadlineDate,
        info.height,
        blockTime,
      );
      before = await getBountyCount();
      setProgress("Waiting for your signature in Adena…");
      const message = buildCreateBountyCall(address, {
        title: t,
        description,
        skills: skillList.join(", "),
        budgetUgnot,
        deadlineHeight,
        criteria,
        reviewer: reviewer.trim(),
      });
      const result = await callRealm(message);
      setTxHash(result.hash);
      setProgress("Transaction sent — waiting for the realm to record it…");
      const after = await pollUntil(
        () => getBountyCount(),
        (count) => count > before,
        { timeoutMs: 45_000, intervalMs: 2_000 },
      );
      if (after <= before) {
        setError(
          `Transaction ${result.hash} was sent but the bounty count has not moved yet — it may still be confirming. Check the marketplace in a moment.`,
        );
        return;
      }
      // The realm recorded it: announce it so the marketplace (and any
      // other page) refetches immediately instead of showing the old list
      // until a manual refresh.
      notifyChainChanged();
      router.push(`/bounties/${after}`);
    } catch (err) {
      // The wallet can report a rejection for a transaction that actually
      // landed — verify against the chain before showing an error. If the
      // bounty count moved, the bounty was created: go to it instead of
      // reporting a failure for a bounty that exists.
      const landed = await actionLanded(
        () => getBountyCount(),
        (count) => count > before,
      );
      if (landed) {
        const after = await getBountyCount().catch(() => before);
        notifyChainChanged();
        router.push(`/bounties/${after}`);
      } else {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      setBusy(false);
      setProgress(null);
    }
  }

  const inputCls =
    "rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none placeholder:text-zinc-500 focus:border-emerald-500";

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Create a bounty</h1>
        <p className="mt-1 text-zinc-400">
          Define scope, reward, deadline, reviewer and acceptance criteria.
          The bounty must be fully funded before it opens for work.
        </p>
      </div>

      {walletStatus !== "connected" && (
        <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
          Connect your Adena wallet to create a bounty — you sign the
          transaction, and your wallet address becomes the bounty owner.{" "}
          <button onClick={() => void connect()} className="underline">
            Connect Adena
          </button>
        </div>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
        <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Fix the realm README" className={inputCls} maxLength={200} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Description</span>
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What needs to be done, and what done looks like…" className={inputCls} maxLength={5000} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="flex items-baseline justify-between">
            <span className="font-medium text-zinc-200">Skills (comma separated)</span>
            <span className="text-xs text-zinc-500">{skills.length}/500</span>
          </span>
          <input value={skills} onChange={(e) => setSkills(e.target.value)} placeholder="Gno, Docs, Frontend" className={inputCls} maxLength={500} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Budget (GNOT)</span>
          <input type="number" min="0" step="any" value={budget} onChange={(e) => setBudget(e.target.value)} placeholder="100" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Deadline</span>
          <input type="datetime-local" value={deadline} onChange={(e) => setDeadline(e.target.value)} className={inputCls} />
          <span className="text-xs text-zinc-500">
            Deadlines are block heights on-chain; the date is converted using
            the chain&apos;s measured block time.
          </span>
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Acceptance criteria</span>
          <textarea rows={3} value={criteria} onChange={(e) => setCriteria(e.target.value)} placeholder="The exact conditions a submission must meet…" className={inputCls} maxLength={5000} />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium text-zinc-200">Reviewer (g1 address)</span>
          <input value={reviewer} onChange={(e) => setReviewer(e.target.value)} placeholder="g1…" className={inputCls} />
          <span className="text-xs text-zinc-500">
            Only this address can approve or reject submissions. It can be
            your own address.
          </span>
        </label>

        {error && (
          <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            {error}
          </div>
        )}
        {progress && (
          <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
            {progress}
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

        <button
          type="submit"
          disabled={busy || walletStatus !== "connected"}
          className="mt-2 rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
        >
          {busy ? "Working…" : "Create bounty on-chain"}
        </button>
        <p className="text-xs text-zinc-500">
          Creating a bounty costs gas plus a storage deposit, charged from
          your wallet in ugnot (a typical bounty cost ~0.2 GNOT on local
          gnodev). The realm validates title, budget, deadline and reviewer
          again on-chain.
        </p>
        </form>

        <aside className="flex flex-col gap-6 lg:sticky lg:top-6 lg:self-start">
          <BountyPreview
            draft={{
              title,
              description,
              skills,
              budget,
              deadline,
              reviewer,
              owner: address ?? null,
            }}
          />
          <HowItWorks />
        </aside>
      </div>

      <PhaseNotice text="Creation writes to the realm. New bounties start as Draft — funding moves them to Funded and opens them for work. Submissions, review and disputes are all live." />
    </div>
  );
}
