// Activity feed builder — the smallest honest read model for BountyRail.
//
// The realm is the only authority for ownership, escrow and settlement.
// This module only *aggregates* realm reads (bounties, submissions,
// settlements, disputes) into a dated, human-readable feed. It stores
// nothing and derives nothing the realm does not already record.
//
// Honesty limit, documented rather than papered over: the Bounty struct
// records only CreatedAt. Funding, opening and closing leave no height on
// the bounty itself, so those events are status-derived and undated
// (height: null) — they say what the bounty is now, not when it changed.
// Only creation, submission, decision, settlement and dispute events
// carry a real block height. A production indexer (named follow-up in the
// README) would record every transition height by watching new blocks;
// this feed deliberately does not invent heights it cannot see.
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
  | "submission"
  | "approval"
  | "rejection"
  | "settlement"
  | "dispute_opened"
  | "dispute_resolved";

export interface ActivityEvent {
  kind: ActivityKind;
  /** Block height when the realm records one; null for status-derived events. */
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
 * block height; undated status-derived events follow, newest bounty first.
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
    // Status-derived: no height is recorded for these transitions, so
    // they are undated by design (see the module header).
    if (b.status === "funded" || b.status === "open") {
      undated.push({
        kind: b.status === "funded" ? "bounty_funded" : "bounty_opened",
        height: null,
        bountyId: b.id,
        actor: b.owner,
        summary:
          b.status === "funded"
            ? `Bounty ${bountyTitle(byId, b.id)} funded — ${formatGnot(b.fundedUgnot)} GNOT held in escrow.`
            : `Bounty ${bountyTitle(byId, b.id)} open for work.`,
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
