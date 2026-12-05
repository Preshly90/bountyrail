import Link from "next/link";
import PhaseNotice from "../../components/PhaseNotice";

// Phase 1 stub: renders on demand; the realm-backed version lands in Phase 2.
export const instant = false;

export default async function BountyDetailPage({
  params,
}: PageProps<"/bounties/[id]">) {
  const { id } = await params;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Link
          href="/bounties"
          className="text-sm text-emerald-400 underline"
        >
          ← Back to marketplace
        </Link>
        <h1 className="mt-2 text-3xl font-bold">
          Bounty <span className="font-mono text-zinc-400">{id}</span>
        </h1>
        <p className="mt-1 text-zinc-400">
          Description, skills, budget, deadline, acceptance criteria, funding
          status and submissions will render here from the realm.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-2">
          <h2 className="font-semibold">About this bounty</h2>
          <p className="mt-2 text-sm leading-relaxed text-zinc-400">
            The realm stores the canonical state: owner, reviewer, budget,
            deadline, acceptance criteria, funding and status. The detail page
            reads it directly — no indexer copy is treated as authority.
          </p>
          <h3 className="mt-5 font-semibold">Acceptance criteria</h3>
          <ul className="mt-2 list-disc pl-5 text-sm text-zinc-400">
            <li>Criteria are defined by the bounty owner at creation.</li>
            <li>Submissions link evidence (hash or reference) to the realm.</li>
            <li>Only the authorized reviewer can approve or reject.</li>
          </ul>
        </div>
        <div className="flex flex-col gap-4">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
            <h2 className="font-semibold">Reward &amp; funding</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Budget, funded amount and escrow state appear here once the
              realm is connected.
            </p>
            <Link
              href={`/review/${id}`}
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

      <PhaseNotice />
    </div>
  );
}
