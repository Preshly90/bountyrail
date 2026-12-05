// Phase 5 verification: exercises the SAME read code the UI uses
// (src/lib/gno.ts — getDeveloperProfile / getPassport) against a live
// chain, after the settlement cycle has run on it via `gnokey maketx
// call` (see /tmp/probe-phase5.sh for the exact invocations).
//   Local gnodev:  npx tsx scripts/verify-phase5.ts \
//                     --dev g1pl9e73xddartey27gcm5asqyhfhswu89l44qun \
//                     --devb g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3 --budget 1000000
//   Onyx testnet:  npx tsx scripts/verify-phase5.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import {
  GnoQueryError,
  RealmNotDeployedError,
  formatGnot,
  getChainInfo,
  getDeveloperProfile,
  getPassport,
  getSettlement,
  getSettlementCount,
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

  // Dev A: one settled bounty, one approved-but-unpaid submission.
  try {
    const p = await getDeveloperProfile(DEV, RPC, REALM);
    check(
      "dev A profile: 1 completed, exactly the budget earned, 2 submissions",
      p.completed === 1 && p.totalEarnedUgnot === BUDGET && p.submissions === 2,
      `completed ${p.completed}, earned ${formatGnot(p.totalEarnedUgnot)} GNOT, submissions ${p.submissions}`,
    );
  } catch (err) {
    check("dev A profile", false, String(err));
  }

  // Dev B: one rejected submission, nothing earned.
  try {
    const p = await getDeveloperProfile(DEVB, RPC, REALM);
    check(
      "dev B profile: 0 completed, 0 earned, 1 submission",
      p.completed === 0 && p.totalEarnedUgnot === 0 && p.submissions === 1,
      `completed ${p.completed}, earned ${formatGnot(p.totalEarnedUgnot)} GNOT, submissions ${p.submissions}`,
    );
  } catch (err) {
    check("dev B profile", false, String(err));
  }

  // Unknown address: zero record, not an error.
  try {
    const p = await getDeveloperProfile(
      "g1unknownxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
      RPC,
      REALM,
    );
    check(
      "unknown address has a zero profile",
      p.completed === 0 && p.totalEarnedUgnot === 0 && p.submissions === 0,
      `completed ${p.completed}, earned ${p.totalEarnedUgnot}, submissions ${p.submissions}`,
    );
  } catch (err) {
    check("unknown address has a zero profile", false, String(err));
  }

  // The Passport for dev A: exactly one entry — the settled submission.
  try {
    const passport = await getPassport(DEV, RPC, REALM);
    check(
      "passport for dev A has exactly one entry (the settled one)",
      passport.entries.length === 1,
      `${passport.entries.length} entr${passport.entries.length === 1 ? "y" : "ies"}`,
    );
    if (passport.entries.length === 1) {
      const e = passport.entries[0];
      check(
        "entry amount matches the settlement exactly",
        e.settlement.amountUgnot === BUDGET,
        `${formatGnot(e.settlement.amountUgnot)} GNOT`,
      );
      check(
        "entry carries the approved submission + bounty behind the payment",
        e.submission?.id === 1 &&
          e.submission?.status === "approved" &&
          e.submission?.reason === "meets all acceptance criteria" &&
          e.submission?.evidenceRef === "https://example.invalid/evidence-1" &&
          e.bounty?.id === 1 &&
          e.bounty?.title === "Phase 5 probe bounty" &&
          e.bounty?.reviewer === "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5",
        `submission #${e.submission?.id} [${e.submission?.status}], bounty "${e.bounty?.title}"`,
      );
      const total = passport.entries.reduce(
        (s, en) => s + en.settlement.amountUgnot,
        0,
      );
      check(
        "entries total matches the profile total exactly",
        total === passport.profile.totalEarnedUgnot &&
          passport.entries.length === passport.profile.completed,
        `${formatGnot(total)} GNOT over ${passport.entries.length} entries`,
      );
      check(
        "approved-but-unpaid submission #3 is not an entry",
        !passport.entries.some((en) => en.submission?.id === 3),
      );
    }
    check(
      "passport dispute history is empty (Phase 6 not built yet)",
      passport.disputedSubmissions.length === 0,
    );
  } catch (err) {
    check("passport for dev A", false, String(err));
  }

  // The Passport for dev B: no entries — a rejection earns nothing.
  try {
    const passport = await getPassport(DEVB, RPC, REALM);
    check(
      "passport for dev B has no entries",
      passport.entries.length === 0 &&
        passport.profile.completed === 0 &&
        passport.profile.totalEarnedUgnot === 0,
      `${passport.entries.length} entries, ${passport.profile.submissions} submission(s) recorded`,
    );
  } catch (err) {
    check("passport for dev B", false, String(err));
  }

  // The rejected submission has no settlement: the read fails closed.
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

  // Settlement totals: exactly one release, exactly the budget.
  try {
    const sts = await listSettlements(RPC, REALM);
    const count = await getSettlementCount(RPC, REALM);
    check(
      "listSettlements agrees with GetSettlementCount",
      sts.length === count,
      `${sts.length} settlement(s)`,
    );
    const released = sts.reduce((sum, s) => sum + s.amountUgnot, 0);
    check(
      "released total equals the probe budget (paid once)",
      released === BUDGET,
      `${formatGnot(released)} GNOT released`,
    );
  } catch (err) {
    check("settlement totals", false, String(err));
  }

  console.log();
  console.log(failures === 0 ? "All checks passed." : `${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

void main();
