export default function PhaseNotice({ text }: { text?: string }) {
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
      {text ??
        "Phase 1 foundation: this page is a working shell. Live on-chain data from the Gno realm lands in Phase 2 — nothing here is presented as a real blockchain state yet."}
    </div>
  );
}
