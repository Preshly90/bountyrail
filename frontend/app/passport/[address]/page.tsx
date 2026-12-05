import PhaseNotice from "../../components/PhaseNotice";

// Phase 1 stub: renders on demand; the realm-backed version lands in Phase 5.
export const instant = false;

export default async function PassportPage({
  params,
}: PageProps<"/passport/[address]">) {
  const { address } = await params;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Contribution Passport</h1>
        <p className="mt-1 font-mono text-sm text-zinc-400 break-all">
          {address}
        </p>
        <p className="mt-2 max-w-2xl text-zinc-400">
          A verified history of completed work — bounties settled, rewards
          earned, who verified the work, evidence links and dispute outcomes.
          Reputation here is earned only through accepted and settled work.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {[
          ["Completed bounties", "—"],
          ["Rewards earned", "— GNOT"],
          ["Disputes", "—"],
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
        Verified contribution history appears here once the realm&apos;s
        GetDeveloperProfile is wired in Phase 5.
      </div>

      <PhaseNotice />
    </div>
  );
}
