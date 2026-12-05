// Phase 6 verification: exercises the SAME read code the UI uses
// (src/lib/gno.ts — getDispute / listDisputes / getDisputeBySubmission /
// getPassport) against a live chain, after the dispute cycle has run on
// it via `gnokey maketx call` (see probe-phase6.sh for the exact
// invocations — bounty #1: dispute opened, settlement locked, upheld,
// then released; bounty #2: dispute opened, overturned, then released).
//   Local gnodev:  npx tsx scripts/verify-phase6.ts \
//                     --dev g1pl9e73xddartey27gcm5asqyhfhswu89l44qun \
//                     --devb g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3 --budget 1000000
//   Onyx testnet:  npx tsx scripts/verify-phase6.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import {
  GnoQueryError,
  RealmNotDeployedError,
  formatGnot,
  getBounty,
  getChainInfo,
  getDeveloperProfile,
  getDispute,
  getDisputeBySubmission,
  getDisputeCount,
  getPassport,
  getSubmission,
  listDisputes,
  listSettlements,
} from "../src/lib/gno";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const RPC = arg("--rpc") ?? process.env.NEXT_PUBLIC_GNO_RPC_URL ?? "http://localhost:26657";
const REALM = arg("--realm") ?? process.env.NEXT_PUBLIC_REALM_PATH ?? "gno.land/r/bountyrail/bountyrail";
const EXPECT_MISSING = process.argv.includes("--expect-missing");
const DEV = arg("--dev") ?? "g1pl9e73xddartey27gcm5asqyhfhswu89l44qun";
const DEVB = arg("--devb") ?? "g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3";
const BUDGET = Number(arg("--budget") ?? "1000000");

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

async function main() {
  console.log(`RPC:   ${RPC}`);
  console.log(`Realm: ${REALM}`);
  console.log();

  try {
    const info = await getChainInfo(RPC);
    check("chain reachable", true, `${info.chainId} @ height ${info.height}`);
  } catch (err) {
    check("chain reachable", false, String(err));
    process.exit(1);
  }

  try {
    await getDeveloperProfile(DEV, RPC, REALM);
  } catch (err) {
    if (err instanceof RealmNotDeployedError) {
      if (EXPECT_MISSING) {
        check("realm not deployed (expected on this chain)", true, REALM);
        console.log("\nAll expected checks passed (realm not deployed yet — Phase 9).");
        process.exit(0);
      }
      check("realm deployed", false, err.message);
      process.exit(1);
    }
    check("GetDeveloperProfile", false, String(err));
    process.exit(1);
  }

  // Dispute #1: dev B challenged the rejection of submission #2; the
  // owner upheld it, so the submission is rejected again and the bounty
  // is back to its pre-dispute status (approved — another submission won).
  try {
    const d = await getDispute(1, RPC, REALM);
    check(
      "dispute #1 is upheld, on submission #2 / bounty #1, by dev B",
      d.id === 1 &&
        d.submissionId === 2 &&
        d.bountyId === 1 &&
        d.disputer === DEVB &&
        d.status === "upheld",
      `status ${d.status}, disputer ${d.disputer.slice(0, 8)}…`,
    );
    check(
      "dispute #1 carries the challenge and the decision reasons",
      d.reason === "my work also met the criteria" &&
        d.resolution === "rejection was correct",
      `"${d.reason}" → "${d.resolution}"`,
    );
    check(
      "dispute #1 restored the bounty's pre-dispute status (approved)",
      d.prevBountyStatus === "approved",
      `prevStatus ${d.prevBountyStatus}`,
    );
    check(
      "dispute #1 opened and resolved on-chain, in order",
      d.openedHeight > 0 && d.resolvedHeight > d.openedHeight,
      `opened ${d.openedHeight}, resolved ${d.resolvedHeight}`,
    );
  } catch (err) {
    check("dispute #1", false, String(err));
  }

  // Dispute #2: dev B challenged the rejection of submission #4; the
  // owner overturned it, so the submission became approved (and was
  // then released) and the bounty is approved.
  try {
    const d = await getDispute(2, RPC, REALM);
    check(
      "dispute #2 is overturned, on submission #4 / bounty #2, by dev B",
      d.id === 2 &&
        d.submissionId === 4 &&
        d.bountyId === 2 &&
        d.disputer === DEVB &&
        d.status === "overturned",
      `status ${d.status}, disputer ${d.disputer.slice(0, 8)}…`,
    );
    check(
      "dispute #2 carries the challenge and the decision reasons",
      d.reason === "the reviewer missed the README I added" &&
        d.resolution === "work does meet the criteria after all",
      `"${d.reason}" → "${d.resolution}"`,
    );
    check(
      "dispute #2 restored the bounty's pre-dispute status (submitted)",
      d.prevBountyStatus === "submitted",
      `prevStatus ${d.prevBountyStatus}`,
    );
    check(
      "dispute #2 opened and resolved on-chain, in order",
      d.openedHeight > 0 && d.resolvedHeight > d.openedHeight,
      `opened ${d.openedHeight}, resolved ${d.resolvedHeight}`,
    );
  } catch (err) {
    check("dispute #2", false, String(err));
  }

  // The dispute list agrees with the count, newest first.
  try {
    const all = await listDisputes(RPC, REALM);
    const count = await getDisputeCount(RPC, REALM);
    check(
      "listDisputes agrees with GetDisputeCount (2 disputes, newest first)",
      all.length === count && count === 2 && all[0].id === 2 && all[1].id === 1,
      `${all.length} dispute(s): #${all.map((d) => d.id).join(", #")}`,
    );
  } catch (err) {
    check("dispute list", false, String(err));
  }

  // No dispute is open now: both submissions have a resolved dispute.
  try {
    const d2 = await getDisputeBySubmission(2, RPC, REALM);
    const d4 = await getDisputeBySubmission(4, RPC, REALM);
    check(
      "no open dispute remains for submissions #2 or #4",
      d2 === null && d4 === null,
      `#2: ${d2 ? "open" : "none"}, #4: ${d4 ? "open" : "none"}`,
    );
  } catch (err) {
    check("getDisputeBySubmission", false, String(err));
  }

  // Submissions ended where the two resolutions say they should.
  try {
    const s1 = await getSubmission(1, RPC, REALM);
    const s2 = await getSubmission(2, RPC, REALM);
    const s3 = await getSubmission(3, RPC, REALM);
    const s4 = await getSubmission(4, RPC, REALM);
    check(
      "submission #1 approved, #2 rejected (upheld), #3 pending, #4 approved (overturned)",
      s1.status === "approved" &&
        s2.status === "rejected" &&
        s3.status === "pending" &&
        s4.status === "approved",
      `#1 ${s1.status}, #2 ${s2.status}, #3 ${s3.status}, #4 ${s4.status}`,
    );
  } catch (err) {
    check("submission outcomes", false, String(err));
  }

  // Bounties were approved at resolution and then released, so both
  // are paid now: #1 was restored to approved by the uphold and then
  // released; #2 was approved by the overturn and then released.
  try {
    const b1 = await getBounty(1, RPC, REALM);
    const b2 = await getBounty(2, RPC, REALM);
    check(
      "bounty #1 paid (upheld then released), bounty #2 paid (overturned then released)",
      b1.status === "paid" && b2.status === "paid",
      `#1 ${b1.status}, #2 ${b2.status}`,
    );
  } catch (err) {
    check("bounty outcomes", false, String(err));
  }

  // Both releases landed exactly once: two settlements, two budgets.
  try {
    const sts = await listSettlements(RPC, REALM);
    const released = sts.reduce((sum, s) => sum + s.amountUgnot, 0);
    check(
      "two settlements, each exactly the budget (paid once)",
      sts.length === 2 && released === 2 * BUDGET,
      `${sts.length} settlement(s), ${formatGnot(released)} GNOT released`,
    );
  } catch (err) {
    check("settlement totals", false, String(err));
  }

  // Profiles: dev A settled once, dev B settled once (the overturn).
  try {
    const p = await getDeveloperProfile(DEV, RPC, REALM);
    check(
      "dev A profile: 1 completed, exactly the budget earned, 1 submission",
      p.completed === 1 && p.totalEarnedUgnot === BUDGET && p.submissions === 1,
      `completed ${p.completed}, earned ${formatGnot(p.totalEarnedUgnot)} GNOT, submissions ${p.submissions}`,
    );
  } catch (err) {
    check("dev A profile", false, String(err));
  }
  try {
    const p = await getDeveloperProfile(DEVB, RPC, REALM);
    check(
      "dev B profile: 1 completed, exactly the budget earned, 2 submissions",
      p.completed === 1 && p.totalEarnedUgnot === BUDGET && p.submissions === 2,
      `completed ${p.completed}, earned ${formatGnot(p.totalEarnedUgnot)} GNOT, submissions ${p.submissions}`,
    );
  } catch (err) {
    check("dev B profile", false, String(err));
  }

  // Passport for dev B: both disputes in the history with context, and
  // the upheld rejection earns nothing (no entry for submission #2).
  try {
    const passport = await getPassport(DEVB, RPC, REALM);
    check(
      "passport for dev B has both disputes, newest first",
      passport.disputes.length === 2 &&
        passport.disputes[0].dispute.id === 2 &&
        passport.disputes[1].dispute.id === 1,
      `${passport.disputes.length} dispute(s)`,
    );
    if (passport.disputes.length === 2) {
      const [overturned, upheld] = passport.disputes;
      check(
        "overturned dispute carries its submission and bounty",
        overturned.submission?.id === 4 &&
          overturned.submission?.status === "approved" &&
          overturned.bounty?.id === 2 &&
          overturned.dispute.resolution === "work does meet the criteria after all",
        `submission #${overturned.submission?.id} [${overturned.submission?.status}], bounty "${overturned.bounty?.title}"`,
      );
      check(
        "upheld dispute carries its submission and bounty",
        upheld.submission?.id === 2 &&
          upheld.submission?.status === "rejected" &&
          upheld.bounty?.id === 1 &&
          upheld.dispute.resolution === "rejection was correct",
        `submission #${upheld.submission?.id} [${upheld.submission?.status}], bounty "${upheld.bounty?.title}"`,
      );
    }
    check(
      "passport for dev B has exactly one entry (the overturned settlement)",
      passport.entries.length === 1 && passport.entries[0].submission?.id === 4,
      `${passport.entries.length} entr${passport.entries.length === 1 ? "y" : "ies"}`,
    );
    check(
      "upheld rejection (#2) is not an entry",
      !passport.entries.some((e) => e.submission?.id === 2),
    );
  } catch (err) {
    check("passport for dev B", false, String(err));
  }

  // Passport for dev A: no disputes, one entry (the undisputed settlement).
  try {
    const passport = await getPassport(DEV, RPC, REALM);
    check(
      "passport for dev A has no disputes and one entry",
      passport.disputes.length === 0 &&
        passport.entries.length === 1 &&
        passport.entries[0].submission?.id === 1,
      `${passport.disputes.length} dispute(s), ${passport.entries.length} entr${passport.entries.length === 1 ? "y" : "ies"}`,
    );
  } catch (err) {
    check("passport for dev A", false, String(err));
  }

  // A missing dispute fails closed, like a missing settlement.
  try {
    await getDispute(99, RPC, REALM);
    check("missing dispute #99 fails closed", false, "returned a dispute");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(
      "missing dispute #99 fails closed",
      err instanceof GnoQueryError && msg.includes("dispute not found"),
      msg,
    );
  }

  console.log();
  console.log(failures === 0 ? "All checks passed." : `${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
