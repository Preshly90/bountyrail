import PhaseNotice from "../../components/PhaseNotice";

// Phase 1 stub: renders on demand; the realm-backed version lands in Phase 4.
export const instant = false;

export default async function ReviewPage({
  params,
}: PageProps<"/review/[id]">) {
  const { id } = await params;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Review submissions</h1>
        <p className="mt-1 font-mono text-sm text-zinc-400 break-all">
          Bounty {id}
        </p>
        <p className="mt-2 max-w-2xl text-zinc-400">
          Reviewer-only view: inspect evidence, approve or reject with a
          reason, and see dispute status. Only the bounty&apos;s authorized
          reviewer can decide.
        </p>
      </div>

      <div className="rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
        No submissions yet. The review flow — ApproveContribution /
        RejectContribution with authorization enforced — lands in Phase 4.
      </div>

      <div className="flex gap-3">
        <button
          disabled
          className="cursor-not-allowed rounded-lg bg-zinc-700 px-5 py-2.5 text-sm font-medium text-zinc-400"
        >
          Approve — Phase 4
        </button>
        <button
          disabled
          className="cursor-not-allowed rounded-lg border border-zinc-700 px-5 py-2.5 text-sm font-medium text-zinc-400"
        >
          Reject — Phase 4
        </button>
      </div>

      <PhaseNotice />
    </div>
  );
}
