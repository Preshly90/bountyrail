// Transaction status stepper: one distinct rendering per transaction
// state (blueprint §4, P1). Renders nothing while idle or in
// preflight (the TxSummary owns that phase). The unknown state is
// explicit — the transaction may have landed, may not have, and the
// only action offered is "Check status", which re-queries the realm
// instead of resending.
"use client";

import { txRpcUrl } from "../lib/config";
import type { RealmCallState } from "../lib/useRealmCall";

export function TxStatusStepper({
  state,
  onCheckStatus,
  onDismiss,
}: {
  state: RealmCallState;
  onCheckStatus: () => void;
  onDismiss: () => void;
}) {
  if (state.phase === "idle" || state.phase === "preflight") return null;

  const txLink =
    state.txHash != null ? (
      <span className="mt-1 block text-xs text-zinc-400">
        Transaction:{" "}
        <code className="break-all font-mono">{state.txHash}</code> ·{" "}
        <a
          href={txRpcUrl(state.txHash)}
          target="_blank"
          rel="noreferrer"
          className="underline"
        >
          public RPC tx lookup
        </a>
      </span>
    ) : null;

  if (state.phase === "awaiting-approval") {
    return (
      <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
        Waiting for your signature in Adena…
      </div>
    );
  }

  if (state.phase === "broadcast") {
    return (
      <div className="rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm text-zinc-300">
        Transaction sent — waiting for the realm to record it…
        {txLink}
      </div>
    );
  }

  if (state.phase === "confirmed") {
    return (
      <div className="rounded-lg border border-emerald-400/40 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200">
        Confirmed on-chain.
        {state.error && (
          <span className="mt-1 block text-xs text-zinc-400">
            The follow-up refresh reported a problem: {state.error}
          </span>
        )}
        {txLink}
        <button
          type="button"
          onClick={onDismiss}
          className="mt-2 font-medium underline"
        >
          Dismiss
        </button>
      </div>
    );
  }

  if (state.phase === "failed") {
    return (
      <div className="rounded-lg border border-red-400/40 bg-red-400/10 px-4 py-3 text-sm text-red-200">
        Transaction failed: {state.error ?? "unknown error"}
        {txLink}
        <button
          type="button"
          onClick={onDismiss}
          className="mt-2 block font-medium underline"
        >
          Dismiss — you can try again
        </button>
      </div>
    );
  }

  // Unknown: the outcome could not be established. Never offer a
  // resend here — only a re-check against the realm.
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
      Transaction status unknown: {state.error ?? "its outcome could not be confirmed."}
      {txLink}
      <p className="mt-2 text-xs text-amber-200/80">
        Checking re-reads the realm — it never resends the transaction.
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onCheckStatus}
          disabled={state.checking}
          className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
        >
          {state.checking ? "Checking…" : "Check status"}
        </button>
        <button
          type="button"
          onClick={onDismiss}
          disabled={state.checking}
          className="rounded-lg border border-zinc-700 px-5 py-2.5 font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-60"
        >
          Dismiss
        </button>
      </div>
    </div>
  );
}
