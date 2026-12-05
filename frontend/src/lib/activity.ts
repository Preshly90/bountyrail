// Activity feed builder — the smallest honest read model for BountyRail.
//
// The realm is the only authority for ownership, escrow and settlement.
// This module only *aggregates* realm reads (bounties, submissions,
// settlements, disputes) into a dated, human-readable feed. It stores
// nothing and derives nothing the realm does not already record.
//
// Transition heights (Phase 8): the Bounty struct now records
// FundedAt / OpenedAt / ClosedAt on-chain, so funding, opening and
// closing are dated events like everything else. (Before Phase 8 the
// Bounty recorded only CreatedAt, so those transitions were undated
// status-derived events — that limit is gone; a production indexer is
// still the named follow-up for full-text search, not for heights.)
import {
  formatGnot,
  type Bounty,
  type Dispute,
  type Settlement,
  type Submission,
} from "./gno";

export type ActivityKind =
  | "bounty_created"
  | "bounty_funded"
  | "bounty_opened"
  | "bounty_closed"
  | "submission"
  | "approval"
  | "rejection"
  | "settlement"
  | "dispute_opened"
  | "dispute_resolved";

export interface ActivityEvent {
  kind: ActivityKind;
  /** Block height when the realm records one; null only when the realm records none. */
  height: number | null;
  bountyId: number;
  submissionId?: number;
  actor?: string;
  summary: string;
}

function short(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}…${address.slice(-4)}`
    : address;
}

function bountyTitle(bounties: Map<number, Bounty>, id: number): string {
  const b = bounties.get(id);
  return b ? `#${id} ${b.title}` : `#${id}`;
}

/**
 * Build the feed from fresh realm reads. Dated events sort newest-first by
 * block height; events the realm never dated (none expected since Phase 8
 * — every transition carries a height) follow, newest bounty first.
 * Nothing here is authoritative — re-reading the realm rebuilds it.
 */
export function buildActivity(
  bounties: Bounty[],
  submissions: Submission[],
  settlements: Settlement[],
  disputes: Dispute[],
): ActivityEvent[] {
  const byId = new Map(bounties.map((b) => [b.id, b]));
  const dated: ActivityEvent[] = [];
  const undated: ActivityEvent[] = [];

  for (const b of bounties) {
    dated.push({
      kind: "bounty_created",
      height: b.createdHeight,
      bountyId: b.id,
      actor: b.owner,
      summary: `Bounty ${bountyTitle(byId, b.id)} created by ${short(b.owner)} — ${formatGnot(b.budgetUgnot)} GNOT.`,
    });
    // Transition events, dated from the heights the realm records
    // (Phase 8). A height of 0 means the transition never happened.
    if (b.fundedHeight > 0) {
      dated.push({
        kind: "bounty_funded",
        height: b.fundedHeight,
        bountyId: b.id,
        actor: b.owner,
        summary: `Bounty ${bountyTitle(byId, b.id)} funded — ${formatGnot(b.fundedUgnot)} GNOT held in escrow.`,
      });
    }
    if (b.openedHeight > 0) {
      dated.push({
        kind: "bounty_opened",
        height: b.openedHeight,
        bountyId: b.id,
        actor: b.owner,
        summary: `Bounty ${bountyTitle(byId, b.id)} open for work.`,
      });
    }
    if (b.closedHeight > 0) {
      dated.push({
        kind: "bounty_closed",
        height: b.closedHeight,
        bountyId: b.id,
        actor: b.owner,
        summary: `Bounty ${bountyTitle(byId, b.id)} closed.`,
      });
    }
  }

  for (const s of submissions) {
    dated.push({
      kind: "submission",
      height: s.createdHeight,
      bountyId: s.bountyId,
      submissionId: s.id,
      actor: s.developer,
      summary: `Submission #${s.id} on bounty ${bountyTitle(byId, s.bountyId)} by ${short(s.developer)}.`,
    });
    if (s.status === "approved" || s.status === "rejected") {
      dated.push({
        kind: s.status === "approved" ? "approval" : "rejection",
        height: s.decidedHeight > 0 ? s.decidedHeight : null,
        bountyId: s.bountyId,
        submissionId: s.id,
        summary:
          s.status === "approved"
            ? `Submission #${s.id} on bounty ${bountyTitle(byId, s.bountyId)} approved${s.reason ? ` — ${s.reason}` : ""}.`
            : `Submission #${s.id} on bounty ${bountyTitle(byId, s.bountyId)} rejected${s.reason ? ` — ${s.reason}` : ""}.`,
      });
    }
  }

  for (const st of settlements) {
    dated.push({
      kind: "settlement",
      height: st.paidHeight,
      bountyId: st.bountyId,
      submissionId: st.submissionId,
      actor: st.recipient,
      summary: `Reward of ${formatGnot(st.amountUgnot)} GNOT released to ${short(st.recipient)} for bounty ${bountyTitle(byId, st.bountyId)}.`,
    });
  }

  for (const d of disputes) {
    dated.push({
      kind: "dispute_opened",
      height: d.openedHeight,
      bountyId: d.bountyId,
      submissionId: d.submissionId,
      actor: d.disputer,
      summary: `Dispute #${d.id} opened on submission #${d.submissionId} (bounty ${bountyTitle(byId, d.bountyId)}) by ${short(d.disputer)}${d.reason ? ` — ${d.reason}` : ""}.`,
    });
    if (d.status !== "open" && d.resolvedHeight > 0) {
      dated.push({
        kind: "dispute_resolved",
        height: d.resolvedHeight,
        bountyId: d.bountyId,
        submissionId: d.submissionId,
        summary:
          d.status === "upheld"
            ? `Dispute #${d.id} upheld — the rejection stands${d.resolution ? ` (${d.resolution})` : ""}.`
            : `Dispute #${d.id} overturned — submission #${d.submissionId} approved and releasable${d.resolution ? ` (${d.resolution})` : ""}.`,
      });
    }
  }

  dated.sort((a, b) => (b.height ?? 0) - (a.height ?? 0));
  undated.sort((a, b) => b.bountyId - a.bountyId);
  return [...dated, ...undated];
}
