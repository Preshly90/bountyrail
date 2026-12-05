// Phase 4 verification: exercises the SAME read code the UI uses
// (src/lib/gno.ts) against a live chain, after the submission + review
// cycle has run on it via `gnokey maketx call` (see /tmp/probe-phase4.sh
// for the exact invocations and their tx hashes).
//   Local gnodev:  npx tsx scripts/verify-phase4.ts --bounty 1 --submission 1 \
//                     --dev g1pl9e73xddartey27gcm5asqyhfhswu89l44qun --budget 1000000
//   Onyx testnet:  npx tsx scripts/verify-phase4.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import {
  GnoQueryError,
  RealmNotDeployedError,
  formatGnot,
  getBounty,
  getBountyCount,
  getChainInfo,
  getSettlement,
  getSubmission,
  getSubmissionCount,
  listBounties,
  listSettlements,
  listSubmissions,
  listSubmissionsForBounty,
} from "../src/lib/gno";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const RPC = arg("--rpc") ?? process.env.NEXT_PUBLIC_GNO_RPC_URL ?? "http://localhost:26657";
const REALM = arg("--realm") ?? process.env.NEXT_PUBLIC_REALM_PATH ?? "gno.land/r/bountyrail/bountyrail";
const EXPECT_MISSING = process.argv.includes("--expect-missing");
const BOUNTY_ID = Number(arg("--bounty") ?? "1");
const SUBMISSION_ID = Number(arg("--submission") ?? "1");
const DEV = arg("--dev") ?? "";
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

  let info;
  try {
    info = await getChainInfo(RPC);
    check("chain reachable", true, `${info.chainId} @ height ${info.height}`);
  } catch (err) {
    check("chain reachable", false, String(err));
    process.exit(1);
  }

  let count: number;
  try {
    count = await getBountyCount(RPC, REALM);
    check("GetBountyCount", true, `${count} bount${count === 1 ? "y" : "ies"}`);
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
    check("GetBountyCount", false, String(err));
    process.exit(1);
  }

  // The paid bounty: escrow drained, status paid.
  try {
    const b = await getBounty(BOUNTY_ID, RPC, REALM);
    check(
      `bounty #${BOUNTY_ID} is paid with zero escrow`,
      b.status === "paid" && b.fundedUgnot === 0 && b.budgetUgnot === BUDGET,
      `#${b.id} [${b.status}] budget ${formatGnot(b.budgetUgnot)} GNOT, funded ${formatGnot(b.fundedUgnot)} GNOT`,
    );
  } catch (err) {
    check(`bounty #${BOUNTY_ID} is paid with zero escrow`, false, String(err));
  }

  // The approved submission behind the payment, with its reason.
  try {
    const s = await getSubmission(SUBMISSION_ID, RPC, REALM);
    check(
      `submission #${SUBMISSION_ID} is approved with a recorded reason`,
      s.status === "approved" &&
        s.bountyId === BOUNTY_ID &&
        s.reason === "meets all acceptance criteria" &&
        s.decidedHeight > s.createdHeight,
      `#${s.id} on bounty #${s.bountyId}, developer ${s.developer.slice(0, 10)}…, reason "${s.reason}"`,
    );
  } catch (err) {
    check(`submission #${SUBMISSION_ID} is approved with a recorded reason`, false, String(err));
  }

  // The rejected submission: decided, reason recorded, never paid.
  try {
    const s = await getSubmission(2, RPC, REALM);
    check(
      "submission #2 is rejected with a recorded reason",
      s.status === "rejected" &&
        s.bountyId === BOUNTY_ID &&
        s.reason === "does not meet criteria" &&
        s.decidedHeight > s.createdHeight,
      `#${s.id}, reason "${s.reason}"`,
    );
  } catch (err) {
    check("submission #2 is rejected with a recorded reason", false, String(err));
  }

  // The resubmission after rejection: pending, from the same developer.
  try {
    const s = await getSubmission(3, RPC, REALM);
    check(
      "submission #3 is the resubmission (pending)",
      s.status === "pending" && s.bountyId === BOUNTY_ID,
      `#${s.id}, developer ${s.developer.slice(0, 10)}…`,
    );
  } catch (err) {
    check("submission #3 is the resubmission (pending)", false, String(err));
  }

  // The settlement record: exact budget, right recipient, on-chain height.
  try {
    const st = await getSettlement(SUBMISSION_ID, RPC, REALM);
    check(
      `settlement for submission #${SUBMISSION_ID} is exact`,
      st.amountUgnot === BUDGET &&
        st.bountyId === BOUNTY_ID &&
        (!DEV || st.recipient === DEV) &&
        st.paidHeight > 0,
      `amount ${formatGnot(st.amountUgnot)} GNOT to ${st.recipient.slice(0, 10)}… at block ${st.paidHeight}`,
    );
  } catch (err) {
    check(`settlement for submission #${SUBMISSION_ID} is exact`, false, String(err));
  }

  // A rejected submission has no settlement: the read fails closed.
  try {
    await getSettlement(2, RPC, REALM);
    check("rejected submission #2 has no settlement", false, "returned a settlement");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(
      "rejected submission #2 has no settlement",
      err instanceof GnoQueryError && msg.includes("settlement not found"),
      msg,
    );
  }

  // List reads agree with the single reads (what the bounty + review
  // pages show).
  try {
    const [sts, subs, bs] = await Promise.all([
      listSettlements(RPC, REALM),
      listSubmissions(RPC, REALM),
      listBounties(RPC, REALM),
    ]);
    const sc = await getSubmissionCount(RPC, REALM);
    check("listSubmissions agrees with GetSubmissionCount", subs.length === sc, `${subs.length} submission(s)`);
    check(
      "listSubmissionsForBounty returns all three for the probe bounty",
      (await listSubmissionsForBounty(BOUNTY_ID, RPC, REALM)).length === 3,
    );
    check(
      "listSettlements contains the probe settlement",
      sts.some((s) => s.submissionId === SUBMISSION_ID && s.amountUgnot === BUDGET),
    );
    const released = sts.reduce((sum, s) => sum + s.amountUgnot, 0);
    console.log(
      `  realm totals: ${bs.length} bount${bs.length === 1 ? "y" : "ies"}, ${subs.length} submissions, released ${formatGnot(released)} GNOT`,
    );
    check("released total equals the probe budget (paid once)", released === BUDGET, `${formatGnot(released)} GNOT released`);
  } catch (err) {
    check("list reads agree", false, String(err));
  }

  // Negative cases: missing records fail closed with readable realm
  // errors, never with a crash or an empty success.
  try {
    await getSubmission(999_999, RPC, REALM);
    check("getSubmission(999999) fails closed", false, "returned a submission");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(
      "getSubmission(999999) fails closed",
      err instanceof GnoQueryError && msg.includes("submission not found"),
      msg,
    );
  }
  try {
    await getBounty(999_999, RPC, REALM);
    check("getBounty(999999) fails closed", false, "returned a bounty");
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    check(
      "getBounty(999999) fails closed",
      err instanceof GnoQueryError && msg.includes("bounty not found"),
      msg,
    );
  }

  console.log();
  console.log(failures === 0 ? "All checks passed." : `${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
