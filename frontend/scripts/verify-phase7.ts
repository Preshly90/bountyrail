// Phase 7 verification: exercises the Phase 7 surfaces against a live
// chain — the dashboard's data sources (getPassport, listSubmissions,
// listBounties), the activity builder (src/lib/activity over live reads),
// and optionally the /api/activity route itself. The chain state it
// checks is built by probe-phase7.sh (bounty #1: full cycle to paid with
// a sha256 evidence hash; bounty #2: created + funded, left open for the
// undated activity event).
//   Local gnodev:  npx tsx scripts/verify-phase7.ts \
//                     --dev g1pl9e73xddartey27gcm5asqyhfhswu89l44qun --budget 1000000
//   With the API route (dev server running): add
//                     --api http://localhost:3000/api/activity
//   Onyx testnet:  npx tsx scripts/verify-phase7.ts --rpc https://rpc.onyx.testnets.gno.land:443 --expect-missing
// The Onyx realm is not deployed yet (Phase 9), so --expect-missing treats
// RealmNotDeployedError as the expected outcome there.
import { buildActivity } from "../src/lib/activity";
import {
  RealmNotDeployedError,
  getBounty,
  getChainInfo,
  getPassport,
  getSettlement,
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

  // Bounty #1 ran the full cycle in probe-phase7.sh: create → fund →
  // open → submit (sha256 evidence hash) → approve → release.
  const b1 = await getBounty(1, RPC, REALM);
  check("bounty #1 paid", b1.status === "paid", `status=${b1.status}`);
  // After release the escrow is drained, so a paid bounty holds 0 —
  // the full funding is proven by the settlement, not the balance.
  check("bounty #1 escrow drained after release", b1.fundedUgnot === 0, `${b1.fundedUgnot} ugnot`);
  const b2 = await getBounty(2, RPC, REALM);
  check("bounty #2 still holds its funding", b2.fundedUgnot === BUDGET, `${b2.fundedUgnot} ugnot`);

  const st = await getSettlement(1, RPC, REALM);
  check("settlement #1 amount = budget", st.amountUgnot === BUDGET, `${st.amountUgnot} ugnot`);
  check("settlement #1 recipient = developer", st.recipient === DEV, st.recipient);
  check("settlement #1 has a real height", st.paidHeight > 0, `block ${st.paidHeight}`);

  // Dashboard data sources: the Passport the dashboard renders, and the
  // submission/bounty lists it filters by wallet.
  const pp = await getPassport(DEV, RPC, REALM);
  check("passport: 1 completed", pp.profile.completed === 1, `${pp.profile.completed}`);
  check(
    "passport: earned = budget",
    pp.profile.totalEarnedUgnot === BUDGET,
    `${pp.profile.totalEarnedUgnot} ugnot`,
  );
  check("passport: 1 settled entry", pp.entries.length === 1, `${pp.entries.length} entries`);
  const subs = await listSubmissions(RPC, REALM);
  check(
    "developer's submission listed",
    subs.some((s) => s.developer === DEV && s.bountyId === 1),
    `${subs.length} submissions total`,
  );
  check(
    "submission carries the sha256 evidence hash",
    subs.some((s) => s.evidenceHash.startsWith("sha256:")),
    subs.find((s) => s.bountyId === 1)?.evidenceHash ?? "none",
  );

  // Activity builder over live reads: dated events carry real heights,
  // the funded-but-unopened bounty #2 is an undated status event.
  const [bs, settlements, disputes] = await Promise.all([
    listBounties(RPC, REALM),
    listSettlements(RPC, REALM),
    listDisputes(RPC, REALM),
  ]);
  const events = buildActivity(bs, subs, settlements, disputes);
  const settled = events.find((e) => e.kind === "settlement");
  check("activity: settlement event", !!settled, settled?.summary ?? "missing");
  check("activity: settlement dated", (settled?.height ?? 0) > 0, `block ${settled?.height}`);
  check("activity: approval event", events.some((e) => e.kind === "approval"));
  check(
    "activity: bounty #2 funded event is undated (no height recorded)",
    events.some((e) => e.kind === "bounty_funded" && e.bountyId === 2 && e.height === null),
  );
  const datedHeights = events.filter((e) => e.height !== null).map((e) => e.height as number);
  check(
    "activity: dated events newest-first",
    datedHeights.every((h, i) => i === 0 || h <= datedHeights[i - 1]),
    datedHeights.join(","),
  );
  check("activity: no disputes in this cycle", events.filter((e) => e.kind.startsWith("dispute")).length === 0);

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
          "api/activity: settlement event present",
          (json.events ?? []).some((e) => e.kind === "settlement"),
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
    console.log(`VERIFY-PHASE7 FAILED: ${failures} check(s) failed`);
    process.exit(1);
  }
  console.log("VERIFY-PHASE7 DONE — all checks passed");
}

void main();
