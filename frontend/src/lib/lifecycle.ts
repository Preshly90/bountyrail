// Bounty lifecycle steps (blueprint §7): a pure derivation of where a
// bounty stands in Fund → Open → Submit → Review → Settle, from the realm
// records the detail pages already load. No step is ever claimed from
// anything but the bounty, its submissions and its settlements.
import type { Bounty, Settlement, Submission } from "./gno";

export type LifecycleStepState = "done" | "current" | "upcoming" | "blocked";

export interface LifecycleStep {
  /** Stable key for rendering. */
  key: string;
  label: string;
  /** Plain-language evidence for the state (block height, counts). */
  detail: string;
  state: LifecycleStepState;
}

const HAPPY_PATH = ["created", "funded", "opened", "reviewed", "paid"] as const;

/**
 * Derive the lifecycle steps for a bounty. Transition heights come from
 * the bounty record (0 = never happened); review and payment come from
 * the submissions / settlements actually on-chain. A disputed bounty
 * blocks the happy path at the review step; a closed bounty ends the
 * path after the last completed step.
 */
export function lifecycleSteps(
  bounty: Bounty,
  submissions: Submission[],
  settlements: Settlement[],
): LifecycleStep[] {
  const decided = submissions.filter((s) => s.decidedHeight > 0);
  const paid = settlements.length > 0;
  const isDisputed =
    bounty.status === "disputed" ||
    submissions.some((s) => s.status === "disputed");
  const isClosed = bounty.status === "closed";

  const doneMap: Record<(typeof HAPPY_PATH)[number], boolean> = {
    created: bounty.createdHeight > 0,
    funded: bounty.fundedHeight > 0,
    opened: bounty.openedHeight > 0,
    reviewed: decided.length > 0,
    paid,
  };

  const firstPending = HAPPY_PATH.findIndex((k) => !doneMap[k]);

  const steps: LifecycleStep[] = [
    {
      key: "created",
      label: "Created",
      detail:
        bounty.createdHeight > 0
          ? `Draft created at block ${bounty.createdHeight}`
          : "Not created yet",
      state: "done",
    },
    {
      key: "funded",
      label: "Funded",
      detail:
        bounty.fundedHeight > 0
          ? `Budget funded at block ${bounty.fundedHeight}`
          : "Awaiting funding — the owner funds the full budget",
      state: "done",
    },
    {
      key: "opened",
      label: "Open for submissions",
      detail:
        bounty.openedHeight > 0
          ? `Opened at block ${bounty.openedHeight}`
          : "Opens once funded",
      state: "done",
    },
    {
      key: "reviewed",
      label: "Reviewed",
      detail:
        decided.length > 0
          ? `${decided.length} submission${decided.length === 1 ? "" : "s"} decided by the reviewer`
          : submissions.length > 0
            ? `${submissions.length} submission${submissions.length === 1 ? "" : "s"} awaiting a reviewer decision`
            : "No submissions yet",
      state: "done",
    },
    {
      key: "paid",
      label: "Paid",
      detail: paid
        ? `${settlements.length} settlement${settlements.length === 1 ? "" : "s"} released from escrow`
        : "Escrow releases once an approved submission is paid",
      state: "done",
    },
  ];

  // Assign states: everything before the first pending step is done; the
  // first pending step is current (or blocked when disputed); the rest
  // are upcoming. A closed bounty has no current step — the path simply
  // ends. A paid bounty is fully done.
  for (let i = 0; i < steps.length; i++) {
    const key = HAPPY_PATH[i];
    if (doneMap[key]) {
      steps[i].state = "done";
    } else if (isClosed) {
      steps[i].state = "upcoming";
      steps[i].detail = "Bounty closed before this step";
    } else if (i === firstPending) {
      steps[i].state = isDisputed ? "blocked" : "current";
      if (isDisputed) {
        steps[i].detail =
          "Blocked — an open dispute locks settlement until the owner resolves it";
      }
    } else {
      steps[i].state = "upcoming";
    }
  }

  if (isDisputed) {
    steps.push({
      key: "disputed",
      label: "Disputed",
      detail:
        "A developer challenged a rejection — settlement is locked until the bounty owner resolves it",
      state: "blocked",
    });
  }
  if (isClosed) {
    steps.push({
      key: "closed",
      label: "Closed",
      detail:
        bounty.closedHeight > 0
          ? `Closed at block ${bounty.closedHeight}`
          : "Closed — no further submissions or payments",
      state: "done",
    });
  }

  return steps;
}
