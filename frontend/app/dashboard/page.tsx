import PhaseNotice from "../components/PhaseNotice";

export default function DashboardPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Developer dashboard</h1>
        <p className="mt-1 text-zinc-400">
          Active contributions, submissions, pending approvals, completed
          tasks and earnings — all read from the realm.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Active contributions", "—"],
          ["Pending approvals", "—"],
          ["Total earned", "— GNOT"],
        ].map(([label, value]) => (
          <div
            key={label}
            className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
          >
            <p className="text-sm text-zinc-400">{label}</p>
            <p className="mt-1 text-2xl font-bold">{value}</p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
        Connect a wallet (Adena) in Phase 7 to see your real contributions
        here. Nothing is shown until then — no sample earnings are presented
        as real.
      </div>

      <PhaseNotice />
    </div>
  );
}
