// Lifecycle timeline (§7): a visual stepper for a bounty's path —
// Created → Funded → Open → Reviewed → Paid — plus Disputed / Closed
// terminal steps when they apply. Each step shows its state in text
// and shape (✓ done, ● current, ○ upcoming, ■ blocked), never by
// colour alone, with the on-chain evidence (block height / counts) as
// the detail line.
"use client";

import { lifecycleSteps, type LifecycleStepState } from "../lib/lifecycle";
import type { Bounty, Settlement, Submission } from "../lib/gno";

const MARK: Record<LifecycleStepState, { glyph: string; label: string }> = {
  done: { glyph: "✓", label: "Done" },
  current: { glyph: "●", label: "In progress" },
  upcoming: { glyph: "○", label: "Not started" },
  blocked: { glyph: "■", label: "Blocked" },
};

const MARK_STYLE: Record<LifecycleStepState, string> = {
  done: "border-success/50 bg-success/15 text-green-300",
  current: "border-accent/60 bg-accent/15 text-accent-strong",
  upcoming: "border-line-strong bg-surface text-faint",
  blocked: "border-warning/50 bg-warning/10 text-amber-300",
};

export function LifecycleTimeline({
  bounty,
  submissions,
  settlements,
}: {
  bounty: Bounty;
  submissions: Submission[];
  settlements: Settlement[];
}) {
  const steps = lifecycleSteps(bounty, submissions, settlements);
  return (
    <section
      aria-label="Bounty lifecycle"
      className="rounded-[var(--radius-card)] border border-line bg-surface p-5"
    >
      <h2 className="font-semibold">Lifecycle</h2>
      <ol className="mt-4 flex flex-col gap-0">
        {steps.map((step, i) => {
          const mark = MARK[step.state];
          const last = i === steps.length - 1;
          return (
            <li key={step.key} className="relative flex gap-3 pb-5 last:pb-0">
              {!last && (
                <span
                  aria-hidden="true"
                  className={`absolute left-[15px] top-8 h-[calc(100%-2rem)] w-px ${
                    step.state === "done" ? "bg-success/50" : "bg-line-strong"
                  }`}
                />
              )}
              <span
                aria-hidden="true"
                className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${MARK_STYLE[step.state]}`}
              >
                {mark.glyph}
              </span>
              <div className="min-w-0 pt-1">
                <p className="text-sm font-medium text-zinc-100">
                  {step.label}{" "}
                  <span className="font-normal text-muted">
                    — {mark.label}
                  </span>
                </p>
                <p className="mt-0.5 text-sm text-muted">{step.detail}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
