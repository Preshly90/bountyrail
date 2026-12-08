// Unit tests for the shared transaction UX (src/lib/useRealmCall.ts).
//
// The state machine lives in `RealmCallController`, a framework-free
// class, so it is tested directly with fake wallet / broadcast / read
// deps — no browser, no Adena extension, no React renderer. The hook
// itself (`useRealmCall`) is a thin `useSyncExternalStore` wrapper over
// this controller.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildTxSummary,
  createRealmCallController,
  isBroadcastTimeoutError,
  type RealmCallDeps,
  type RealmCallPlan,
  type TxSummary,
} from "./useRealmCall";
import type { TransactionMessage } from "@adena-wallet/sdk";

const CALLER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const REALM = "gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SUMMARY: TxSummary = buildTxSummary({
  action: "Fund bounty #3",
  functionName: "FundBounty",
  amountUgnot: 15_000_000,
  recipient: "BountyRail realm escrow",
  irreversibilityNote: "The budget is held in escrow until paid or refunded.",
});

interface FakeDeps extends RealmCallDeps {
  /** Calls recorded in order, for the live-account-before-write check. */
  callOrder: string[];
  /** Broadcast outcomes consumed in order ("ok" | Error). */
  broadcastOutcomes: Array<"ok" | Error>;
  /** verifyLanded outcomes consumed in order. */
  landedOutcomes: boolean[];
  /** Addresses buildMessage was called with. */
  buildCallers: string[];
  /** How many times verifyLanded ran. */
  verifyCalls: number;
  /** How many times callRealm ran. */
  broadcastCalls: number;
  /** Deferred broadcast currently in flight, for the duplicate test. */
  broadcastDeferred: ReturnType<
    typeof deferred<{ hash: string }>
  > | null;
}

function makeDeps(overrides: Partial<FakeDeps> = {}): FakeDeps {
  const deps = {
    callOrder: [],
    broadcastOutcomes: ["ok"],
    landedOutcomes: [true],
    buildCallers: [],
    verifyCalls: 0,
    broadcastCalls: 0,
    broadcastDeferred: null,
    ...overrides,
  } as FakeDeps;
  deps.requireLiveAccount = async () => {
    deps.callOrder.push("requireLiveAccount");
    return { address: CALLER, chainId: "onyx-1" };
  };
  deps.ensureNetwork = async () => {
    deps.callOrder.push("ensureNetwork");
  };
  deps.callRealm = async () => {
    deps.callOrder.push("callRealm");
    deps.broadcastCalls += 1;
    if (deps.broadcastDeferred) return deps.broadcastDeferred.promise;
    const next = deps.broadcastOutcomes.shift() ?? "ok";
    if (next instanceof Error) throw next;
    return { hash: "ABCDEF1234" };
  };
  return deps;
}

function makePlan(overrides: Partial<RealmCallPlan> = {}, deps: FakeDeps): RealmCallPlan {
  return {
    buildMessage: (caller: string) => {
      deps.buildCallers.push(caller);
      return { type: "/vm.m_call", value: {} } as unknown as TransactionMessage;
    },
    verifyLanded: async () => {
      deps.verifyCalls += 1;
      return deps.landedOutcomes.shift() ?? false;
    },
    ...overrides,
  };
}

test("buildTxSummary carries action, realm, function, amount, recipient and note", () => {
  assert.equal(SUMMARY.action, "Fund bounty #3");
  assert.equal(SUMMARY.realmPath, REALM);
  assert.equal(SUMMARY.functionName, "FundBounty");
  assert.equal(SUMMARY.amountUgnot, 15_000_000);
  assert.equal(SUMMARY.denomination, "ugnot");
  assert.equal(SUMMARY.recipient, "BountyRail realm escrow");
  assert.match(SUMMARY.irreversibilityNote, /escrow/);
  // No amount / no recipient stay null, with no denomination.
  const bare = buildTxSummary({
    action: "Open bounty #3",
    functionName: "OpenBounty",
    irreversibilityNote: "Opening is recorded on-chain.",
  });
  assert.equal(bare.amountUgnot, null);
  assert.equal(bare.denomination, null);
  assert.equal(bare.recipient, null);
});

test("happy path: preflight → awaiting-approval → broadcast → confirmed, live account first", async () => {
  const deps = makeDeps();
  let confirmed = false;
  const plan = makePlan({ onConfirmed: () => void (confirmed = true) }, deps);
  const ctl = createRealmCallController(deps);
  assert.equal(ctl.getState().phase, "idle");
  assert.equal(ctl.begin(SUMMARY, plan), true);
  assert.equal(ctl.getState().phase, "preflight");
  assert.deepEqual(ctl.getState().summary, SUMMARY);

  await ctl.confirm();
  const state = ctl.getState();
  assert.equal(state.phase, "confirmed");
  assert.equal(state.txHash, "ABCDEF1234");
  assert.equal(state.pending, false);
  assert.equal(confirmed, true);
  // Live account + network were verified before the broadcast, and the
  // message was built for the live address — never a page-load address.
  assert.deepEqual(deps.callOrder, [
    "ensureNetwork",
    "requireLiveAccount",
    "callRealm",
  ]);
  assert.deepEqual(deps.buildCallers, [CALLER]);
  // The confirming read ran exactly once.
  assert.equal(deps.verifyCalls, 1);
});

test("duplicate submission prevention: a second confirm while in flight is a no-op", async () => {
  const deps = makeDeps();
  deps.broadcastDeferred = deferred<{ hash: string }>();
  const ctl = createRealmCallController(deps);
  assert.equal(ctl.begin(SUMMARY, makePlan({}, deps)), true);
  const first = ctl.confirm();
  // Still awaiting approval (broadcast deferred) — a second confirm and
  // a second begin must both be refused.
  assert.equal(ctl.getState().pending, true);
  assert.equal(await ctl.confirm(), false);
  assert.equal(ctl.begin(SUMMARY, makePlan({}, deps)), false);
  deps.broadcastDeferred.resolve({ hash: "ABCDEF1234" });
  await first;
  assert.equal(ctl.getState().phase, "confirmed");
  assert.equal(deps.broadcastCalls, 1);
  assert.deepEqual(deps.buildCallers, [CALLER]);
});

test("cancelPreflight sends nothing and returns to idle", async () => {
  const deps = makeDeps();
  const ctl = createRealmCallController(deps);
  assert.equal(ctl.begin(SUMMARY, makePlan({}, deps)), true);
  assert.equal(ctl.cancelPreflight(), true);
  assert.equal(ctl.getState().phase, "idle");
  assert.equal(ctl.getState().summary, null);
  assert.equal(deps.broadcastCalls, 0);
  // Confirm with no preflight is a no-op.
  assert.equal(await ctl.confirm(), false);
});

test("wallet rejection after broadcast is checked against the chain; unlanded means failed", async () => {
  const deps = makeDeps({
    broadcastOutcomes: [new Error("Transaction rejected in the Adena wallet.")],
    landedOutcomes: [false],
  });
  let failedWith: string | null = null;
  const ctl = createRealmCallController(deps);
  ctl.begin(
    SUMMARY,
    makePlan({ onFailed: (msg) => void (failedWith = msg) }, deps),
  );
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "failed");
  assert.match(failedWith ?? "", /rejected/i);
  assert.equal(deps.broadcastCalls, 1);
  // The landed check ran once (false-negative rule) and nothing was resent.
  assert.equal(deps.verifyCalls, 1);
});

test("wallet false-negative: a 'rejected' broadcast that landed is a success", async () => {
  const deps = makeDeps({
    broadcastOutcomes: [new Error("Transaction rejected in the Adena wallet.")],
    landedOutcomes: [true],
  });
  let confirmed = false;
  const ctl = createRealmCallController(deps);
  ctl.begin(
    SUMMARY,
    makePlan({ onConfirmed: () => void (confirmed = true) }, deps),
  );
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "confirmed");
  assert.equal(confirmed, true);
  assert.equal(deps.broadcastCalls, 1);
});

test("broadcast timeout → unknown, never a blind resubmit; check status re-queries only", async () => {
  const deps = makeDeps({
    broadcastOutcomes: [new Error("Adena timed out talking to the network")],
    // First landed check (in the failure path): not landed yet.
    // Second (checkStatus): landed.
    landedOutcomes: [false, true],
  });
  let unknownWith: string | null = null;
  let confirmed = false;
  const ctl = createRealmCallController(deps);
  ctl.begin(
    SUMMARY,
    makePlan(
      {
        onUnknown: (msg) => void (unknownWith = msg),
        onConfirmed: () => void (confirmed = true),
      },
      deps,
    ),
  );
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "unknown");
  assert.match(unknownWith ?? "", /unknown/i);
  assert.equal(deps.broadcastCalls, 1);
  assert.equal(confirmed, false);

  // Check status re-queries the realm instead of resending.
  assert.equal(await ctl.checkStatus(), true);
  assert.equal(ctl.getState().phase, "confirmed");
  assert.equal(confirmed, true);
  assert.equal(deps.broadcastCalls, 1);
  assert.equal(deps.verifyCalls, 2);
});

test("broadcast success with no confirming record is unknown, not confirmed — a hash alone never confirms", async () => {
  const deps = makeDeps({ landedOutcomes: [false, false] });
  let confirmed = false;
  const ctl = createRealmCallController(deps);
  ctl.begin(
    SUMMARY,
    makePlan({ onConfirmed: () => void (confirmed = true) }, deps),
  );
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "unknown");
  assert.equal(ctl.getState().txHash, "ABCDEF1234");
  assert.equal(confirmed, false);
  // A second check that still finds nothing stays unknown.
  assert.equal(await ctl.checkStatus(), true);
  assert.equal(ctl.getState().phase, "unknown");
  assert.equal(deps.broadcastCalls, 1);
});

test("release requires the settlement record: confirmed only once the settlement read proves payment", async () => {
  // The release page's verifyLanded: the settlement record must exist.
  // Simulate the realm before the release (no settlement) and after.
  let settlementExists = false;
  const deps = makeDeps();
  const ctl = createRealmCallController(deps);
  let confirmed = false;
  const plan: RealmCallPlan = {
    buildMessage: () =>
      ({ type: "/vm.m_call", value: {} }) as unknown as TransactionMessage,
    // The settlement read: false while no record exists, true once it does.
    verifyLanded: async () => {
      deps.verifyCalls += 1;
      return settlementExists;
    },
    onConfirmed: () => void (confirmed = true),
  };
  ctl.begin(
    buildTxSummary({
      action: "Release reward",
      functionName: "ReleaseReward",
      amountUgnot: 15_000_000,
      recipient: CALLER,
      irreversibilityNote: "The escrow pays exactly once.",
    }),
    plan,
  );
  await ctl.confirm();
  // Broadcast returned a hash, but no settlement exists — not confirmed.
  assert.equal(ctl.getState().phase, "unknown");
  assert.equal(confirmed, false);

  // The settlement lands; check status now confirms.
  settlementExists = true;
  assert.equal(await ctl.checkStatus(), true);
  assert.equal(ctl.getState().phase, "confirmed");
  assert.equal(confirmed, true);
  assert.equal(deps.broadcastCalls, 1);
});

test("pre-broadcast failure (no live account) fails immediately with no landed check", async () => {
  const deps = makeDeps();
  deps.requireLiveAccount = async () => {
    throw new Error("Adena returned no account — unlock the wallet and try again.");
  };
  let failedWith: string | null = null;
  const ctl = createRealmCallController(deps);
  ctl.begin(
    SUMMARY,
    makePlan({ onFailed: (msg) => void (failedWith = msg) }, deps),
  );
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "failed");
  assert.match(failedWith ?? "", /no account/i);
  // Nothing was broadcast, so no landed check ran.
  assert.equal(deps.broadcastCalls, 0);
  assert.equal(deps.verifyCalls, 0);
});

test("checkStatus is a no-op outside the unknown state", async () => {
  const deps = makeDeps();
  const ctl = createRealmCallController(deps);
  assert.equal(await ctl.checkStatus(), false);
  ctl.begin(SUMMARY, makePlan({}, deps));
  assert.equal(await ctl.checkStatus(), false);
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "confirmed");
  assert.equal(await ctl.checkStatus(), false);
  assert.equal(deps.verifyCalls, 1);
});

test("reset clears a terminal state so a new transaction can begin", async () => {
  const deps = makeDeps({ landedOutcomes: [false] });
  const ctl = createRealmCallController(deps);
  ctl.begin(SUMMARY, makePlan({}, deps));
  await ctl.confirm();
  assert.equal(ctl.getState().phase, "unknown");
  ctl.reset();
  assert.deepEqual(ctl.getState(), {
    phase: "idle",
    summary: null,
    txHash: null,
    error: null,
    pending: false,
    checking: false,
  });
  assert.equal(ctl.begin(SUMMARY, makePlan({}, deps)), true);
});

test("isBroadcastTimeoutError separates timeouts from rejections and realm errors", () => {
  for (const msg of [
    "Adena timed out talking to the network",
    "request timeout",
    "fetch failed",
    "cannot reach the Gno RPC: ECONNRESET",
  ]) {
    assert.equal(isBroadcastTimeoutError(new Error(msg)), true, msg);
  }
  for (const msg of [
    "Transaction rejected in the Adena wallet.",
    "caller is not the bounty owner",
    "bounty not found",
  ]) {
    assert.equal(isBroadcastTimeoutError(new Error(msg)), false, msg);
  }
});
