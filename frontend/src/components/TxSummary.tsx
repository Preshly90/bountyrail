// Preflight summary: what the user checks before signing a realm
// write. Rendered when the transaction hook is in its "preflight"
// phase — nothing is broadcast until the user confirms this summary.
"use client";

import { formatGnot } from "../lib/gno";
import type { TxSummary } from "../lib/useRealmCall";

export function TxSummary({
  summary,
  onConfirm,
  onCancel,
}: {
  summary: TxSummary;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-400/5 px-4 py-3 text-sm">
      <h3 className="font-semibold text-amber-200">
        Check before signing — {summary.action}
      </h3>
      <dl className="mt-2 flex flex-col gap-1 text-zinc-300">
        <div>
          <dt className="inline text-zinc-500">Realm: </dt>
          <dd className="inline break-all font-mono text-xs">{summary.realmPath}</dd>
        </div>
        <div>
          <dt className="inline text-zinc-500">Call: </dt>
          <dd className="inline font-mono text-xs">{summary.functionName}</dd>
        </div>
        {summary.amountUgnot !== null && (
          <div>
            <dt className="inline text-zinc-500">Amount: </dt>
            <dd className="inline font-medium text-zinc-100">
              {formatGnot(summary.amountUgnot)} GNOT
            </dd>
          </div>
        )}
        {summary.recipient && (
          <div>
            <dt className="inline text-zinc-500">Recipient: </dt>
            <dd className="inline break-all font-mono text-xs">{summary.recipient}</dd>
          </div>
        )}
      </dl>
      <p className="mt-2 text-zinc-400">{summary.irreversibilityNote}</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={onConfirm}
          className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400"
        >
          Confirm in Adena
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-zinc-700 px-5 py-2.5 font-medium text-zinc-300 hover:bg-zinc-800"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
