// Provenance badge (§8): every Passport field carries a label saying
// whether it is verified on-chain or user-provided. The badge is text +
// a shape (✓ vs ✎), never colour alone.
"use client";

import type { Provenance } from "../lib/passportProvenance";
import { PROVENANCE_LABELS, PROVENANCE_NOTES } from "../lib/passportProvenance";

export function ProvenanceBadge({ provenance }: { provenance: Provenance }) {
  const verified = provenance === "verified";
  return (
    <span
      title={PROVENANCE_NOTES[provenance]}
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${
        verified
          ? "border-success/40 bg-success/10 text-green-300"
          : "border-warning/40 bg-warning/10 text-amber-300"
      }`}
    >
      <span aria-hidden="true">{verified ? "✓" : "✎"}</span>
      {PROVENANCE_LABELS[provenance]}
    </span>
  );
}
