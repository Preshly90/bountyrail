// Unit tests for the Adena message builders (src/lib/adena.ts).
// The builders produce the exact MsgCall values that were proven against
// local gnodev with `gnokey maketx call` in the Phase 2 probes — same
// function names, same argument order, same types. Signing itself needs
// the Adena extension and cannot run in Node; it is covered by the
// manual browser check in scripts/verify-phase2.ts notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AdenaNotInstalledError,
  AdenaRejectedError,
  GAS_FEE_UGNOT,
  GAS_WANTED,
  connectWallet,
  describeWalletFailure,
  isAdenaInstalled,
  isWalletRejection,
  waitForAdenaInstalled,
  buildCloseBountyCall,
  buildCreateBountyCall,
  buildFundBountyCall,
  buildMsgCall,
  buildOpenBountyCall,
  buildRefundBountyCall,
  buildReleaseRewardCall,
  buildRejectContributionCall,
  buildApproveContributionCall,
  buildOpenDisputeCall,
  buildResolveDisputeCall,
  buildSubmitContributionCall,
  buildUpdateBountyCall,
} from "./adena";

const CALLER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const REALM = "gno.land/r/bountyrail/bountyrail";

test("gas constants cover the proven usage and the chain minimum price", () => {
  // Proven on gnodev (Phase 2 + Phase 3 probes): create 3,519,269,
  // update 3,248,801, close 3,038,411, fund 4,139,216, open 3,470,887,
  // submit 4,287,465, approve 4,047,420, refund 4,142,270, release
  // 5,183,156 — the release is the binding call and exceeded the old
  // 5,000,000 cap, so the wanted value must clear it with headroom.
  assert.ok(GAS_WANTED >= 6_000_000, "gas wanted must cover the proven release cost with headroom");
  // Chain minimum gas price is 1 ugnot per 1000 gas.
  assert.ok(GAS_FEE_UGNOT >= GAS_WANTED / 1000, "fee must meet the chain minimum");
});

test("describeWalletFailure maps every known SDK failure type", () => {
  const known: Array<[string, RegExp]> = [
    ["CONNECTION_REJECTED", /rejected/i],
    ["SWITCH_NETWORK_REJECTED", /switch/i],
    ["ADD_NETWORK_REJECTED", /adding/i],
    ["TRANSACTION_REJECTED", /rejected/i],
    ["SIGN_REJECTED", /rejected/i],
    ["WALLET_LOCKED", /locked/i],
    ["NOT_CONNECTED", /not connected/i],
    ["NO_ACCOUNT", /no account/i],
    ["NETWORK_TIMEOUT", /timed out/i],
  ];
  for (const [type, pattern] of known) {
    assert.match(
      describeWalletFailure(type, "fallback"),
      pattern,
      `${type} should get a specific message, not the fallback`,
    );
  }
  assert.equal(
    describeWalletFailure("SOME_FUTURE_TYPE", "fallback"),
    "fallback",
    "unknown types must fall through to the caller's fallback",
  );
  assert.equal(
    describeWalletFailure(undefined, "fallback"),
    "fallback",
  );
});

test("isWalletRejection flags rejections and lock/not-connected states", () => {
  assert.equal(isWalletRejection("TRANSACTION_REJECTED"), true);
  assert.equal(isWalletRejection("SIGN_REJECTED"), true);
  assert.equal(isWalletRejection("CONNECTION_REJECTED"), true);
  assert.equal(isWalletRejection("WALLET_LOCKED"), true);
  assert.equal(isWalletRejection("NOT_CONNECTED"), true);
  assert.equal(isWalletRejection("UNADDED_NETWORK"), false);
  assert.equal(isWalletRejection("NETWORK_TIMEOUT"), false);
  assert.equal(isWalletRejection(undefined), false);
});

test("AdenaRejectedError keeps its default message and accepts a specific one", () => {
  assert.equal(
    new AdenaRejectedError().message,
    "Transaction rejected in the Adena wallet.",
  );
  assert.equal(
    new AdenaRejectedError("Adena did not connect.").message,
    "Adena did not connect.",
  );
  assert.equal(new AdenaRejectedError().name, "AdenaRejectedError");
});

test("connectWallet fails fast when no extension is present", async () => {
  // Node has no window.adena, so this is the no-extension path.
  await assert.rejects(connectWallet(), AdenaNotInstalledError);
});

test("buildMsgCall produces a /vm.m_call message matching the gnokey probe", () => {
  const msg = buildMsgCall(CALLER, "GetBountyCount", [], REALM);
  assert.equal(msg.type, "/vm.m_call");
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.caller, CALLER);
  assert.equal(v.send, "");
  assert.equal(v.max_deposit, "");
  assert.equal(v.pkg_path, REALM);
  assert.equal(v.func, "GetBountyCount");
  assert.deepEqual(v.args, []);
});

test("buildCreateBountyCall matches the proven gnokey invocation", () => {
  const msg = buildCreateBountyCall(CALLER, {
    title: "Fix the realm README",
    description: "Update the realm README with Phase 2 status",
    skills: "Gno, Docs",
    budgetUgnot: 100_000_000,
    deadlineHeight: 100_000,
    criteria: "README lists Phase 2 as done",
    reviewer: CALLER,
  });
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "CreateBounty");
  assert.deepEqual(v.args, [
    "Fix the realm README",
    "Update the realm README with Phase 2 status",
    "Gno, Docs",
    "100000000",
    "100000",
    "README lists Phase 2 as done",
    CALLER,
  ]);
});

test("buildUpdateBountyCall matches the realm's UpdateBounty signature", () => {
  const msg = buildUpdateBountyCall(CALLER, {
    id: 1,
    title: "Fix the realm README (updated)",
    description: "Update the realm README with Phase 2 status",
    skills: "Gno, Docs",
    criteria: "README lists Phase 2 as done",
    deadlineHeight: 200_000,
  });
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "UpdateBounty");
  assert.deepEqual(v.args, [
    "1",
    "Fix the realm README (updated)",
    "Update the realm README with Phase 2 status",
    "Gno, Docs",
    "README lists Phase 2 as done",
    "200000",
  ]);
});

test("buildCloseBountyCall matches the realm's CloseBounty signature", () => {
  const msg = buildCloseBountyCall(CALLER, 1);
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "CloseBounty");
  assert.deepEqual(v.args, ["1"]);
});

test("buildMsgCall carries an explicit send amount when given", () => {
  const msg = buildMsgCall(CALLER, "FundBounty", ["1"], REALM, "1000000ugnot");
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.send, "1000000ugnot");
});

test("buildFundBountyCall attaches exactly the budget in ugnot", () => {
  const msg = buildFundBountyCall(CALLER, 2, 1_000_000, REALM);
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "FundBounty");
  assert.deepEqual(v.args, ["2"]);
  assert.equal(v.send, "1000000ugnot");
  assert.equal(v.pkg_path, REALM);
});

test("buildOpenBountyCall matches the realm's OpenBounty signature", () => {
  const msg = buildOpenBountyCall(CALLER, 2);
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "OpenBounty");
  assert.deepEqual(v.args, ["2"]);
  assert.equal(v.send, "");
});

test("buildReleaseRewardCall matches the realm's ReleaseReward signature", () => {
  const msg = buildReleaseRewardCall(CALLER, 1);
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "ReleaseReward");
  assert.deepEqual(v.args, ["1"]);
  assert.equal(v.send, "");
});

test("buildRefundBountyCall matches the realm's RefundBounty signature", () => {
  const msg = buildRefundBountyCall(CALLER, 2);
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "RefundBounty");
  assert.deepEqual(v.args, ["2"]);
  assert.equal(v.send, "");
});

test("buildSubmitContributionCall matches the realm's SubmitContribution signature", () => {
  const msg = buildSubmitContributionCall(CALLER, {
    bountyId: 3,
    evidenceHash: "bafyexample",
    evidenceRef: "https://example.com/pr/1",
  });
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "SubmitContribution");
  assert.deepEqual(v.args, ["3", "bafyexample", "https://example.com/pr/1"]);
  assert.equal(v.send, "");
});

test("buildApproveContributionCall carries the submission id and reason", () => {
  const msg = buildApproveContributionCall(CALLER, 2, "meets all acceptance criteria");
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "ApproveContribution");
  assert.deepEqual(v.args, ["2", "meets all acceptance criteria"]);
  assert.equal(v.send, "");
});

test("buildRejectContributionCall carries the submission id and reason", () => {
  const msg = buildRejectContributionCall(CALLER, 2, "does not meet criteria");
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "RejectContribution");
  assert.deepEqual(v.args, ["2", "does not meet criteria"]);
  assert.equal(v.send, "");
});

test("buildOpenDisputeCall carries the submission id and reason", () => {
  const msg = buildOpenDisputeCall(CALLER, 2, "my work also met the criteria");
  const v = msg.value as unknown as Record<string, unknown>;
  assert.equal(v.func, "OpenDispute");
  assert.deepEqual(v.args, ["2", "my work also met the criteria"]);
  assert.equal(v.send, "");
});

test("buildResolveDisputeCall carries the dispute id, boolean and reason", () => {
  const upheld = buildResolveDisputeCall(CALLER, 1, false, "rejection was correct");
  const v1 = upheld.value as unknown as Record<string, unknown>;
  assert.equal(v1.func, "ResolveDispute");
  assert.deepEqual(v1.args, ["1", "false", "rejection was correct"]);
  assert.equal(v1.send, "");
  const overturned = buildResolveDisputeCall(
    CALLER,
    2,
    true,
    "work does meet the criteria after all",
  );
  const v2 = overturned.value as unknown as Record<string, unknown>;
  assert.equal(v2.func, "ResolveDispute");
  assert.deepEqual(v2.args, ["2", "true", "work does meet the criteria after all"]);
  assert.equal(v2.send, "");
});

// ---------------------------------------------------------------------------
// Provider detection (regression: 2026-12-08 Mises late injection).
//
// Mises Browser injects `window.adena` asynchronously after page load.
// The blueprint upgrade decided "not installed" from a single
// mount-time read, so the header showed "Get Adena" on a phone that
// had Adena. Detection must wait out a grace window instead.
// ---------------------------------------------------------------------------

interface FakeWindow {
  adena?: unknown;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
}

/** Install a fake `window` with a controllable `adena` slot. */
function installFakeWindow(t: { after: (fn: () => void) => void }): FakeWindow {
  const fake: FakeWindow = {
    adena: undefined,
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };
  (globalThis as unknown as { window: FakeWindow }).window = fake;
  t.after(() => {
    delete (globalThis as unknown as { window?: FakeWindow }).window;
  });
  return fake;
}

test("isAdenaInstalled reads window.adena live, not once at import", (t) => {
  const fake = installFakeWindow(t);
  assert.equal(isAdenaInstalled(), false, "absent provider must read false");
  fake.adena = {};
  assert.equal(isAdenaInstalled(), true, "injected provider must read true");
  fake.adena = undefined;
  assert.equal(isAdenaInstalled(), false, "removed provider must read false again");
});

test("waitForAdenaInstalled resolves true immediately when already installed", async (t) => {
  const fake = installFakeWindow(t);
  fake.adena = {};
  assert.equal(await waitForAdenaInstalled(1000, 10), true);
});

test("waitForAdenaInstalled resolves true when the provider appears mid-wait (late injection)", async (t) => {
  const fake = installFakeWindow(t);
  // Mises case: no provider at load, injected ~30ms later.
  globalThis.setTimeout(() => {
    fake.adena = {};
  }, 30);
  assert.equal(await waitForAdenaInstalled(1000, 10), true);
});

test("waitForAdenaInstalled resolves false when the provider never appears", async (t) => {
  installFakeWindow(t);
  assert.equal(await waitForAdenaInstalled(50, 10), false);
});

test("waitForAdenaInstalled resolves false when aborted", async (t) => {
  installFakeWindow(t);
  const abort = new AbortController();
  const result = waitForAdenaInstalled(5000, 10, abort.signal);
  abort.abort();
  assert.equal(await result, false);
});
