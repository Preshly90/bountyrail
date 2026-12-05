export default function PhaseNotice({ text }: { text?: string }) {
  return (
    <div className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-4 py-3 text-sm text-amber-200">
      {text ??
        "BountyRail reads live state from the Gno realm — every figure on this page comes from the chain, not from samples."}
    </div>
  );
}
