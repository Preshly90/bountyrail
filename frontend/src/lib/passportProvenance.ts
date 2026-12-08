// Contribution Passport provenance (blueprint §8): which fields are
// verified on-chain and which are user-authored, and a read-only
// verification summary derived only from on-chain settlements.
//
// The rule, stated once here so every label agrees: a field is
// "verified" only when it comes from a realm record (a settlement, a
// dispute, or the profile counters the realm maintains). Anything a
// person typed — bounty titles and descriptions, reviewer reasons,
// evidence links — is "user-provided" and is never presented as proof
// of completed work. A link never proves work; the settlement does.
import type { Passport } from "./gno";

export type Provenance = "verified" | "user-provided";

export const PROVENANCE_LABELS: Record<Provenance, string> = {
  verified: "Verified on-chain",
  "user-provided": "User-provided",
};

export const PROVENANCE_NOTES: Record<Provenance, string> = {
  verified:
    "This value comes from a realm record — a settlement, dispute or profile counter the chain maintains.",
  "user-provided":
    "This was typed by a person. It is shown as written and is not proof of completed work.",
};

/**
 * Provenance for each Passport field. Profile counters and settlement
 * facts are realm-derived (verified); bounty text, reviewer reasons and
 * evidence links are user-authored. The evidence hash is recorded
 * on-chain as submitted — the hash itself is verified as recorded, but
 * the content it points to is not.
 */
export type PassportField =
  | "completed"
  | "totalEarned"
  | "submissions"
  | "settlementAmount"
  | "settlementBlock"
  | "bountyTitle"
  | "bountyDescription"
  | "reviewerReason"
  | "evidenceHash"
  | "evidenceLink"
  | "disputeReason"
  | "disputeDecision";

export const PASSPORT_FIELD_PROVENANCE: Record<PassportField, Provenance> = {
  completed: "verified",
  totalEarned: "verified",
  submissions: "verified",
  settlementAmount: "verified",
  settlementBlock: "verified",
  bountyTitle: "user-provided",
  bountyDescription: "user-provided",
  reviewerReason: "user-provided",
  evidenceHash: "verified",
  evidenceLink: "user-provided",
  disputeReason: "user-provided",
  disputeDecision: "verified",
};

export function provenanceOf(field: PassportField): Provenance {
  return PASSPORT_FIELD_PROVENANCE[field];
}

export interface VerificationSummary {
  /** Settled contributions — the only earned reputation. */
  settlementCount: number;
  /** Total ugnot released across those settlements. */
  totalEarnedUgnot: number;
  /** Settlement references: id + paid block height (the realm records
   * no tx hash on a settlement, so the block is the reference). */
  settlementRefs: { id: number; paidHeight: number; amountUgnot: number }[];
  /** Dispute outcomes, by decision. */
  disputes: { total: number; open: number; overturned: number; upheld: number };
  /** True when the profile counters agree with the settlement list. */
  profileAgrees: boolean;
}

/**
 * Read-only verification summary, derived only from the Passport's
 * on-chain records. It adds no claim the realm data does not support:
 * settlement references are ids + block heights, and dispute counts
 * come from the dispute records themselves.
 */
export function buildVerificationSummary(passport: Passport): VerificationSummary {
  const settlementRefs = passport.entries.map((e) => ({
    id: e.settlement.id,
    paidHeight: e.settlement.paidHeight,
    amountUgnot: e.settlement.amountUgnot,
  }));
  const totalEarnedUgnot = settlementRefs.reduce(
    (sum, r) => sum + r.amountUgnot,
    0,
  );
  const disputes = {
    total: passport.disputes.length,
    open: passport.disputes.filter((d) => d.dispute.status === "open").length,
    overturned: passport.disputes.filter(
      (d) => d.dispute.status === "overturned",
    ).length,
    upheld: passport.disputes.filter((d) => d.dispute.status === "upheld")
      .length,
  };
  return {
    settlementCount: passport.entries.length,
    totalEarnedUgnot,
    settlementRefs,
    disputes,
    profileAgrees:
      totalEarnedUgnot === passport.profile.totalEarnedUgnot &&
      passport.entries.length === passport.profile.completed,
  };
}
