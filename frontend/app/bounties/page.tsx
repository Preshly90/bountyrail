import Link from "next/link";
import PhaseNotice from "../components/PhaseNotice";

// UI preview card — clearly labelled, NOT real on-chain data.
const PREVIEW = {
  id: "preview-1",
  title: "Example bounty — fix the realm README (UI preview)",
  project: "BountyRail",
  reward: "100 GNOT",
  skills: ["Gno", "Docs"],
  status: "Open",
  deadline: "2026-12-18",
};

export default function BountiesPage() {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Bounty marketplace</h1>
          <p className="mt-1 text-zinc-400">
            Discover funded tasks, filter by skill, reward and status.
          </p>
        </div>
        <Link
          href="/bounties/new"
          className="rounded-lg bg-emerald-500 px-4 py-2 text-sm font-medium text-emerald-950 hover:bg-emerald-400"
        >
          + Create bounty
        </Link>
      </div>

      <div className="flex flex-wrap gap-3">
        <input
          placeholder="Search bounties…"
          className="min-w-56 flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm outline-none placeholder:text-zinc-500 focus:border-emerald-500"
        />
        <select className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm">
          <option>All statuses</option>
          <option>Open</option>
          <option>Funded</option>
          <option>Submitted</option>
          <option>Paid</option>
        </select>
        <select className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-sm">
          <option>All skills</option>
          <option>Gno</option>
          <option>Frontend</option>
          <option>Docs</option>
        </select>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <article className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="flex items-start justify-between gap-3">
            <h2 className="font-semibold leading-snug">{PREVIEW.title}</h2>
            <span className="shrink-0 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
              {PREVIEW.status}
            </span>
          </div>
          <p className="mt-1 text-sm text-zinc-500">
            {PREVIEW.project} · deadline {PREVIEW.deadline}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            {PREVIEW.skills.map((s) => (
              <span
                key={s}
                className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
              >
                {s}
              </span>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between">
            <span className="font-bold text-emerald-400">
              {PREVIEW.reward}
            </span>
            <Link
              href={`/bounties/${PREVIEW.id}`}
              className="text-sm font-medium text-emerald-400 underline"
            >
              View details →
            </Link>
          </div>
          <p className="mt-3 border-t border-zinc-800 pt-3 text-xs text-amber-300/80">
            UI preview card — not a real on-chain bounty.
          </p>
        </article>
        <div className="flex items-center justify-center rounded-xl border border-dashed border-zinc-700 p-8 text-center text-sm text-zinc-500">
          Live bounties load here once the realm connection lands in Phase 2.
        </div>
      </div>

      <PhaseNotice />
    </div>
  );
}
