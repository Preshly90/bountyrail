import PhaseNotice from "../components/PhaseNotice";

export default function EscrowPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Escrow dashboard</h1>
        <p className="mt-1 text-zinc-400">
          Funded, pending, released and disputed rewards — with transaction
          references, straight from the realm.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        {[
          ["Funded", "— GNOT"],
          ["Pending release", "— GNOT"],
          ["Released", "— GNOT"],
          ["Disputed", "— GNOT"],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
          >
            <p className="text-sm text-zinc-400">{label}</p>
            <p className="mt-1 text-xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
        Escrow accounting and one-time settlement land in Phase 3. Until then
        no amounts are shown — an empty escrow is honest, a mocked balance
        would not be.
      </div>

      <PhaseNotice />
    </div>
  );
}
