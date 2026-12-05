// Phase 2 verification: exercises the SAME read code the UI uses
// (src/lib/gno.ts) against a live chain, plus the negative cases.
//   Local gnodev:  npx tsx scripts/verify-phase2.ts
//   Onyx testnet:  npx tsx scripts/verify-phase2.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import {
  GnoQueryError,
  RealmNotDeployedError,
  dateFromDeadlineHeight,
  estimateBlockTimeSeconds,
  formatGnot,
  getBounty,
  getBountyCount,
  getChainInfo,
  listBounties,
} from "../src/lib/gno";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const RPC = arg("--rpc") ?? process.env.NEXT_PUBLIC_GNO_RPC_URL ?? "http://localhost:26657";
const REALM = arg("--realm") ?? process.env.NEXT_PUBLIC_REALM_PATH ?? "gno.land/r/bountyrail/bountyrail";
const EXPECT_MISSING = process.argv.includes("--expect-missing");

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

  let blockTime = 3.4;
  try {
    blockTime = await estimateBlockTimeSeconds(RPC);
    check("block time estimated", true, `${blockTime.toFixed(2)}s/block`);
  } catch (err) {
    check("block time estimated", false, String(err));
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

  try {
    const list = await listBounties(RPC, REALM);
    check("listBounties", list.length === count, `${list.length} read back`);
    for (const b of list) {
      const date = dateFromDeadlineHeight(b.deadlineHeight, info.height, blockTime);
      console.log(
        `  #${b.id} [${b.status}] ${b.title} — ${formatGnot(b.budgetUgnot)} GNOT, ` +
          `deadline ${date.toLocaleString()} (block ${b.deadlineHeight}), owner ${b.owner.slice(0, 10)}…`,
      );
    }
  } catch (err) {
    check("listBounties", false, String(err));
  }

  // Negative case: a bounty that does not exist must fail closed with a
  // readable realm error, never with a crash or an empty success.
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
