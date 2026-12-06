// Live preview + how-it-works sidebar for the create-bounty page.
// The preview mirrors the marketplace bounty card exactly, so what the
// creator types is what contributors will see. The timeline walks through
// the six on-chain states a bounty passes through.
"use client";

export type PreviewDraft = {
  title: string;
  description: string;
  skills: string;
  budget: string;
  deadline: string;
  reviewer: string;
  owner: string | null;
};

function shortAddress(addr: string): string {
  if (addr.length <= 12) return addr;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function deadlineLabel(value: string): string {
  if (!value) return "No deadline set yet";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Invalid deadline";
  return `${d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })} · ${d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

export function BountyPreview({ draft }: { draft: PreviewDraft }) {
  const skillList = draft.skills
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const title = draft.title.trim();
  const description = draft.description.trim();
  const budget = draft.budget.trim();
  const reviewer = draft.reviewer.trim();

  return (
    <div>
      <div className="rounded-2xl bg-gradient-to-br from-emerald-400/70 via-teal-400/30 to-sky-400/50 p-px shadow-[0_0_40px_-12px_rgba(16,185,129,0.55)]">
        <article className="rounded-[15px] bg-zinc-900/95 p-5">
          <div className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold tracking-wide text-emerald-300">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              LIVE PREVIEW
            </span>
            <span className="rounded-full bg-zinc-500/15 px-2.5 py-0.5 text-xs font-medium text-zinc-300">
              draft
            </span>
          </div>

          <h2 className="mt-4 text-lg font-semibold leading-snug">
            {title || (
              <span className="text-zinc-600">Your bounty title</span>
            )}
          </h2>
          <p className="mt-1 line-clamp-3 text-sm text-zinc-400">
            {description || (
              <span className="text-zinc-600">
                Your description will appear here — tell contributors what
                done looks like.
              </span>
            )}
          </p>

          <div className="mt-3 flex flex-wrap gap-2">
            {skillList.length > 0 ? (
              skillList.map((s) => (
                <span
                  key={s}
                  className="rounded-md bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300"
                >
                  {s}
                </span>
              ))
            ) : (
              <span className="text-xs text-zinc-600">
                Add skills to see them here
              </span>
            )}
          </div>

          <div className="mt-4 flex items-end justify-between gap-3 border-t border-zinc-800 pt-4">
            <span className="font-bold text-emerald-400">
              {budget ? `${budget} GNOT` : "— GNOT"}
            </span>
            <span className="text-right text-xs text-zinc-500">
              {deadlineLabel(draft.deadline)}
            </span>
          </div>

          <p className="mt-3 text-xs text-zinc-500">
            Reviewer:{" "}
            {reviewer ? (
              <span className="font-mono text-zinc-300">
                {shortAddress(reviewer)}
              </span>
            ) : (
              "—"
            )}
            {draft.owner && (
              <>
                {" · "}Owner:{" "}
                <span className="font-mono text-zinc-300">
                  {shortAddress(draft.owner)}
                </span>
              </>
            )}
          </p>
        </article>
      </div>
      <p className="mt-2 text-center text-xs text-zinc-500">
        This is how your bounty will look on the Marketplace.
      </p>
    </div>
  );
}

const STEPS = [
  {
    title: "Draft",
    desc: "You define the work, reward, deadline and reviewer.",
  },
  {
    title: "Funded",
    desc: "The full reward locks in transparent escrow.",
  },
  {
    title: "Open",
    desc: "Anyone can pick it up and submit their work.",
  },
  {
    title: "Submitted",
    desc: "Work arrives with evidence for the reviewer.",
  },
  {
    title: "Approved",
    desc: "The reviewer approves — or it goes to dispute.",
  },
  {
    title: "Paid",
    desc: "Escrow releases the reward, and the contributor earns a Passport stamp.",
  },
] as const;

export function HowItWorks() {
  return (
    <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
      <h2 className="text-sm font-semibold tracking-wide text-zinc-200">
        How a bounty moves
      </h2>
      <ol className="relative mt-4 flex flex-col gap-5">
        <span
          aria-hidden
          className="absolute bottom-2 left-[15px] top-2 w-px bg-gradient-to-b from-emerald-400 via-sky-400 to-amber-400 opacity-60"
        />
        {STEPS.map((step, i) => (
          <li key={step.title} className="relative flex gap-3">
            <span
              className={
                i === 0
                  ? "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-emerald-500 text-xs font-bold text-emerald-950 ring-4 ring-emerald-500/20"
                  : "relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900 text-xs font-bold text-zinc-300"
              }
            >
              {i + 1}
            </span>
            <div className="min-w-0 pt-0.5">
              <p className="flex flex-wrap items-center gap-2 text-sm font-semibold text-zinc-100">
                {step.title}
                {i === 0 && (
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                    You are here
                  </span>
                )}
              </p>
              <p className="mt-0.5 text-sm leading-snug text-zinc-400">
                {step.desc}
              </p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
