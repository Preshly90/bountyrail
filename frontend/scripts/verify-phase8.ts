// Phase 8 verification: exercises the Phase 8 surfaces against a live
// chain — deadline enforcement (an expired-but-open bounty), transition
// heights on the Bounty record, the ListBounties read helper, and the
// dated activity feed. The chain state it checks is built by
// probe-phase8.sh (65 bounties incl. 50 fillers, 6 submissions, 3
// settlements, 2 disputes; bounty #1 paid, #3 closed, #54 open-but-expired).
//   Local gnodev:  npx tsx scripts/verify-phase8.ts \
//                     --dev g1pl9e73xddartey27gcm5asqyhfhswu89l44qun \
//                     --devb g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3 --budget 1000000
//   With the API route (dev server running): add
//                     --api http://localhost:3000/api/activity
//   Onyx testnet:  npx tsx scripts/verify-phase8.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import { buildActivity } from "../src/lib/activity";
import {
  RealmNotDeployedError,
  getBounty,
  getBountyCount,
  getChainInfo,
  getDisputeCount,
  getPassport,
  getSettlementCount,
  getSubmissionCount,
  listBounties,
  listDisputes,
  listSettlements,
  listSubmissions,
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
const API = arg("--api");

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
    await getBounty(1, RPC, REALM);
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
    check("bounty #1 readable", false, String(err));
    process.exit(1);
  }
  check("realm deployed", true, REALM);

  // Counts from the Phase 8 probe.
  check("bounty count = 65", (await getBountyCount(RPC, REALM)) === 65);
  check("submission count = 6", (await getSubmissionCount(RPC, REALM)) === 6);
  check("settlement count = 3", (await getSettlementCount(RPC, REALM)) === 3);
  check("dispute count = 2", (await getDisputeCount(RPC, REALM)) === 2);

  // Transition heights (Phase 8): bounty #1 ran the full cycle.
  const b1 = await getBounty(1, RPC, REALM);
  check("bounty #1 paid", b1.status === "paid", `status=${b1.status}`);
  check("bounty #1 createdHeight = 7", b1.createdHeight === 7, `block ${b1.createdHeight}`);
  check("bounty #1 fundedHeight = 9", b1.fundedHeight === 9, `block ${b1.fundedHeight}`);
  check("bounty #1 openedHeight = 11", b1.openedHeight === 11, `block ${b1.openedHeight}`);
  check("bounty #1 closedHeight = 0", b1.closedHeight === 0, `${b1.closedHeight}`);
  // Bounty #3 was closed from draft: only CreatedAt and ClosedAt set.
  const b3 = await getBounty(3, RPC, REALM);
  check("bounty #3 closed", b3.status === "closed", `status=${b3.status}`);
  check("bounty #3 closedHeight > 0", b3.closedHeight > 0, `block ${b3.closedHeight}`);
  check("bounty #3 funded/opened heights are 0", b3.fundedHeight === 0 && b3.openedHeight === 0);
  // Bounty #54 is open but expired: deadline 143, still funded, never submitted.
  const b54 = await getBounty(54, RPC, REALM);
  check("bounty #54 still open", b54.status === "open", `status=${b54.status}`);
  check("bounty #54 deadline = 143", b54.deadlineHeight === 143, `deadline ${b54.deadlineHeight}`);
  const chain = await getChainInfo(RPC);
  check("bounty #54 deadline is past", chain.height > b54.deadlineHeight, `chain ${chain.height} > 143`);
  check("bounty #54 escrow intact", b54.fundedUgnot === BUDGET, `${b54.fundedUgnot} ugnot`);

  // ListBounties helper: one call returns all 65 in creation order.
  const all = await listBounties(RPC, REALM);
  check("listBounties returns 65", all.length === 65, `${all.length}`);
  check("listBounties newest-first", all[0].id === 65 && all[all.length - 1].id === 1, `first ${all[0].id}, last ${all[all.length - 1].id}`);
  check("listBounties carries transition heights", all.some((b) => b.fundedHeight > 0 && b.openedHeight > 0));

  // Passports from settled work only (probe §9 matrix, M10).
  const ppA = await getPassport(DEV, RPC, REALM);
  check("passport A: 2 completed", ppA.profile.completed === 2, `${ppA.profile.completed}`);
  check("passport A: earned = 2x budget", ppA.profile.totalEarnedUgnot === 2 * BUDGET, `${ppA.profile.totalEarnedUgnot}`);
  const ppB = await getPassport(DEVB, RPC, REALM);
  check("passport B: 1 completed", ppB.profile.completed === 1, `${ppB.profile.completed}`);
  check("passport B: earned = budget", ppB.profile.totalEarnedUgnot === BUDGET, `${ppB.profile.totalEarnedUgnot}`);

  // Activity builder over live reads: fund/open/close are now dated.
  const [bs, subs, settlements, disputes] = await Promise.all([
    listBounties(RPC, REALM),
    listSubmissions(RPC, REALM),
    listSettlements(RPC, REALM),
    listDisputes(RPC, REALM),
  ]);
  const events = buildActivity(bs, subs, settlements, disputes);
  const funded = events.find((e) => e.kind === "bounty_funded" && e.bountyId === 2);
  check("activity: bounty #2 funded event dated", (funded?.height ?? 0) > 0, `block ${funded?.height}`);
  const closed = events.find((e) => e.kind === "bounty_closed" && e.bountyId === 3);
  check("activity: bounty #3 closed event dated", (closed?.height ?? 0) > 0, `block ${closed?.height}`);
  check("activity: no undated events", events.every((e) => e.height !== null), `${events.filter((e) => e.height === null).length} undated`);
  const datedHeights = events.map((e) => e.height as number);
  check(
    "activity: dated events newest-first",
    datedHeights.every((h, i) => i === 0 || h <= datedHeights[i - 1]),
    datedHeights.slice(0, 8).join(","),
  );
  check("activity: 4 dispute events (opened + resolved x2)", events.filter((e) => e.kind.startsWith("dispute")).length === 4);

  // The /api/activity route, when a dev server is running.
  if (API) {
    try {
      const res = await fetch(`${API}?limit=100`, { cache: "no-store" });
      const json = (await res.json()) as {
        total?: number;
        events?: Array<{ kind?: string; height?: number | null }>;
        error?: string;
      };
      check("api/activity: HTTP 200", res.ok, res.ok ? "" : json.error ?? `HTTP ${res.status}`);
      if (res.ok) {
        check(
          "api/activity: closed event present and dated",
          (json.events ?? []).some((e) => e.kind === "bounty_closed" && (e.height ?? 0) > 0),
          `total=${json.total}`,
        );
        check(
          "api/activity: total matches builder",
          json.total === events.length,
          `api=${json.total} builder=${events.length}`,
        );
      }
    } catch (err) {
      check("api/activity reachable", false, String(err));
    }
  } else {
    console.log("SKIP  api/activity route (pass --api <url> with the dev server running)");
  }

  console.log();
  if (failures > 0) {
    console.log(`VERIFY-PHASE8 FAILED: ${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("VERIFY-PHASE8 DONE — all checks passed");
}

void main();
