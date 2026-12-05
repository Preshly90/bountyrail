"use client";

import PhaseNotice from "../../components/PhaseNotice";

const FIELDS = [
  { label: "Title", type: "text", placeholder: "e.g. Fix the realm README" },
  {
    label: "Description",
    type: "textarea",
    placeholder: "What needs to be done, and what done looks like…",
  },
  {
    label: "Skills (comma separated)",
    type: "text",
    placeholder: "Gno, Docs, Frontend",
  },
  {
    label: "Budget (GNOT)",
    type: "number",
    placeholder: "100",
  },
  { label: "Deadline", type: "date", placeholder: "" },
  {
    label: "Acceptance criteria",
    type: "textarea",
    placeholder: "The exact conditions a submission must meet…",
  },
  {
    label: "Reviewer (g1 address)",
    type: "text",
    placeholder: "g1…",
  },
];

export default function CreateBountyPage() {
  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-3xl font-bold">Create a bounty</h1>
        <p className="mt-1 text-zinc-400">
          Define scope, reward, deadline, reviewer and acceptance criteria.
          The bounty must be fully funded before it opens for work.
        </p>
      </div>

      <form
        className="flex max-w-2xl flex-col gap-4"
        onSubmit={(e) => e.preventDefault()}
      >
        {FIELDS.map((f) =>
          f.type === "textarea" ? (
            <label key={f.label} className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-zinc-200">{f.label}</span>
              <textarea
                rows={3}
                placeholder={f.placeholder}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none placeholder:text-zinc-500 focus:border-emerald-500"
              />
            </label>
          ) : (
            <label key={f.label} className="flex flex-col gap-1 text-sm">
              <span className="font-medium text-zinc-200">{f.label}</span>
              <input
                type={f.type}
                placeholder={f.placeholder}
                className="rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 outline-none placeholder:text-zinc-500 focus:border-emerald-500"
              />
            </label>
          ),
        )}
        <button
          type="submit"
          disabled
          title="On-chain creation lands in Phase 2"
          className="mt-2 cursor-not-allowed rounded-lg bg-zinc-700 px-5 py-2.5 font-medium text-zinc-400"
        >
          Create bounty — on-chain in Phase 2
        </button>
      </form>

      <PhaseNotice text="Phase 1: the form is real UI, but submission is disabled until the realm's CreateBounty call is wired in Phase 2. No transaction is sent from this page yet." />
    </div>
  );
}
