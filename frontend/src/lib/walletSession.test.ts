// Unit tests for the wallet session controller (src/lib/walletSession.ts).
//
// The controller is tested against a fake SDK port: every extension call
// is controllable (deferred promises, call counters, listener capture),
// so the timeout, single-flight, re-fetch-after-switch and reconciliation
// behaviours are provable without a browser or the Adena extension.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_CONNECT_TIMEOUT_MS,
  DISCONNECT_NOTE,
  WalletSessionError,
  createWalletSessionController,
  describeWalletState,
  type WalletSdkAccountResponse,
  type WalletSdkNetworkResponse,
  type WalletSdkPort,
  type WalletSdkVoidResponse,
} from "./walletSession";

const ADDR_A = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const ADDR_B = "g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6";
const EXPECTED_CHAIN = "onyx-1";
const WRONG_CHAIN = "gno.land";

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

function okVoid(type = "SWITCH_NETWORK_SUCCESS"): WalletSdkVoidResponse {
  return { status: "success", type, message: "", data: null };
}

function failVoid(type: string): WalletSdkVoidResponse {
  return { status: "failure", type, message: "", data: null };
}

/** Controllable fake of the Adena SDK port. */
class FakeSdk implements WalletSdkPort {
  account: { address: string; chainId: string } | null = {
    address: ADDR_A,
    chainId: EXPECTED_CHAIN,
  };
  networkChainId: string | null = EXPECTED_CHAIN;
  accountFailureType: string | undefined = undefined;
  accountThrows = false;
  networkThrows = false;
  networkFailureType: string | undefined = undefined;
  /** When set, connectWallet() returns this deferred instead of resolving. */
  connectDeferred: ReturnType<typeof deferred<void>> | null = null;
  connectShouldThrow: Error | null = null;

  getAccountCalls = 0;
  getNetworkCalls = 0;
  connectCalls = 0;
  switchCalls = 0;
  addNetworkCalls = 0;
  disconnectCalls = 0;
  /** When true, switchNetwork "succeeds" but the chain never changes. */
  switchLeavesWrongChain = false;
  /** When set, switchNetwork fails with this type. */
  switchFailureType: string | undefined = undefined;

  private accountListeners: Array<(address: string) => void> = [];
  private networkListeners: Array<(chainId: string) => void> = [];

  async getAccount(): Promise<WalletSdkAccountResponse> {
    this.getAccountCalls += 1;
    if (this.accountThrows) throw new Error("not connect wallet");
    if (!this.account) {
      return {
        status: "failure",
        type: this.accountFailureType ?? "NOT_CONNECTED",
        message: "",
        data: null,
      };
    }
    return {
      status: "success",
      type: "GET_ACCOUNT_SUCCESS",
      message: "",
      data: { address: this.account.address, chainId: this.account.chainId },
    };
  }

  async getNetwork(): Promise<WalletSdkNetworkResponse> {
    this.getNetworkCalls += 1;
    if (this.networkThrows) throw new Error("extension unreachable");
    if (this.networkFailureType) {
      return {
        status: "failure",
        type: this.networkFailureType,
        message: "",
        data: null,
      };
    }
    return {
      status: "success",
      type: "GET_NETWORK_SUCCESS",
      message: "",
      data: { chainId: this.networkChainId ?? undefined },
    };
  }

  async connectWallet(): Promise<void> {
    this.connectCalls += 1;
    if (this.connectShouldThrow) throw this.connectShouldThrow;
    if (this.connectDeferred) return this.connectDeferred.promise;
  }

  async switchNetwork(options: {
    chainId: string;
  }): Promise<WalletSdkVoidResponse> {
    this.switchCalls += 1;
    if (this.switchFailureType) return failVoid(this.switchFailureType);
    if (!this.switchLeavesWrongChain) this.networkChainId = options.chainId;
    return okVoid();
  }

  async addNetwork(): Promise<WalletSdkVoidResponse> {
    this.addNetworkCalls += 1;
    return okVoid("ADD_NETWORK_SUCCESS");
  }

  disconnectWallet(): void {
    this.disconnectCalls += 1;
  }

  onChangeAccount(options: { callback: (address: string) => void }): void {
    this.accountListeners.push(options.callback);
  }

  onChangeNetwork(options: { callback: (chainId: string) => void }): void {
    this.networkListeners.push(options.callback);
  }

  emitAccount(address: string): void {
    for (const cb of [...this.accountListeners]) cb(address);
  }

  emitNetwork(chainId: string): void {
    for (const cb of [...this.networkListeners]) cb(chainId);
  }
}

function tick(ms = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("default connect timeout is 30s", () => {
  assert.equal(DEFAULT_CONNECT_TIMEOUT_MS, 30_000);
});

test("connect() fast path: already-connected site needs no popup", async () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  const account = await session.connect();
  assert.equal(account.address, ADDR_A);
  assert.equal(account.chainId, EXPECTED_CHAIN);
  assert.equal(sdk.connectCalls, 0, "getAccount proved the session — no popup");
  assert.equal(session.getState().status, "connected");
  assert.equal(session.getState().canSign, true);
  assert.ok(session.getState().lastVerifiedAt !== null);
});

test("connect() opens one popup when not connected, then verifies live", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  const session = createWalletSessionController(sdk);
  const pending = session.connect();
  assert.equal(session.getState().status, "connecting");
  await tick();
  assert.equal(sdk.connectCalls, 1);
  // The popup approval lands the account; the post-establish poll sees it.
  sdk.account = { address: ADDR_A, chainId: EXPECTED_CHAIN };
  const account = await pending;
  assert.equal(account.address, ADDR_A);
  assert.equal(session.getState().status, "connected");
});

test("single-flight: two concurrent connects open exactly one popup", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  const gate = deferred<void>();
  sdk.connectDeferred = gate;
  const session = createWalletSessionController(sdk, {
    connectTimeoutMs: 1_000,
  });
  const first = session.connect();
  const second = session.connect();
  await tick();
  assert.equal(sdk.connectCalls, 1, "second caller must share the flight");
  assert.equal(session.getState().status, "connecting");
  sdk.account = { address: ADDR_A, chainId: EXPECTED_CHAIN };
  gate.resolve();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(a, b);
  assert.equal(session.getState().status, "connected");
});

test("timeout: a popup promise that never resolves becomes timed-out, and the no-popup retry recovers it", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  // The establish promise never settles — the known slow-phone hang.
  sdk.connectDeferred = deferred<void>();
  const session = createWalletSessionController(sdk, {
    connectTimeoutMs: 30,
  });
  await assert.rejects(session.connect(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "timed-out");
    return true;
  });
  assert.equal(session.getState().status, "timed-out");
  assert.equal(session.getState().canSign, false);
  const copy = describeWalletState(session.getState());
  assert.equal(copy.actionLabel, "Check connection again");
  assert.match(copy.body, /does not open another popup/);

  // Adena recorded the approval while the popup hung: the retry must
  // pick the session up WITHOUT opening another popup.
  sdk.account = { address: ADDR_A, chainId: EXPECTED_CHAIN };
  const before = sdk.connectCalls;
  const account = await session.retryConnectionCheck();
  assert.equal(account.address, ADDR_A);
  assert.equal(sdk.connectCalls, before, "retry must not open a popup");
  assert.equal(session.getState().status, "connected");
});

test("timeout: a late popup resolution after the timeout is picked up without a new popup", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  const gate = deferred<void>();
  sdk.connectDeferred = gate;
  const session = createWalletSessionController(sdk, {
    connectTimeoutMs: 20,
  });
  const failed = session.connect();
  await assert.rejects(failed, WalletSessionError);
  assert.equal(session.getState().status, "timed-out");
  // The hung popup finally resolves and the account is now live.
  sdk.account = { address: ADDR_A, chainId: EXPECTED_CHAIN };
  gate.resolve();
  await tick(50);
  assert.equal(session.getState().status, "connected");
  assert.equal(sdk.connectCalls, 1, "no second popup was opened");
});

test("re-fetch after switch: a switch that reports success but leaves the wrong chain is rejected", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  sdk.switchLeavesWrongChain = true;
  const session = createWalletSessionController(sdk);
  await assert.rejects(session.ensureNetwork(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "wrong-network");
    return true;
  });
  // The switch call "succeeded" but the fresh read proves the chain is
  // still wrong — the session must not claim to be connected.
  assert.equal(session.getState().status, "wrong-network");
  assert.equal(session.getState().chainId, WRONG_CHAIN);
  assert.equal(session.getState().canSign, false);
  assert.equal(sdk.switchCalls, 1);
});

test("re-fetch after switch: a real switch is confirmed by the fresh read", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const session = createWalletSessionController(sdk);
  const live = await session.ensureNetwork();
  assert.equal(live.chainId, EXPECTED_CHAIN);
  assert.equal(sdk.getNetworkCalls, 2, "one read before, one after the switch");
  assert.equal(session.getState().status, "connected");
});

test("connect() switches a wrong-chain session and only then reports connected", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const session = createWalletSessionController(sdk);
  const account = await session.connect();
  assert.equal(account.chainId, EXPECTED_CHAIN);
  assert.equal(sdk.switchCalls, 1);
  assert.equal(session.getState().status, "connected");
  assert.equal(session.getState().chainId, EXPECTED_CHAIN);
});

test("connect() on a rejected switch lands in wrong-network, not connected", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  sdk.switchFailureType = "SWITCH_NETWORK_REJECTED";
  const session = createWalletSessionController(sdk);
  await assert.rejects(session.connect(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "wrong-network");
    return true;
  });
  assert.equal(session.getState().status, "wrong-network");
  assert.equal(session.getState().canSign, false);
  assert.match(session.getState().error ?? "", /switch/i);
});

test("wrong-network state: silent restore never auto-switches, and signing is blocked", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const session = createWalletSessionController(sdk);
  const state = await session.restore();
  assert.equal(state.status, "wrong-network");
  assert.equal(state.address, ADDR_A);
  assert.equal(state.chainId, WRONG_CHAIN);
  assert.equal(state.canSign, false);
  assert.equal(sdk.switchCalls, 0, "silent restore must not switch networks");
  const copy = describeWalletState(state);
  assert.equal(copy.title, "Wrong network");
  assert.match(copy.body, new RegExp(WRONG_CHAIN));
  assert.match(copy.body, new RegExp(EXPECTED_CHAIN));
  assert.equal(copy.actionLabel, `Switch to ${EXPECTED_CHAIN}`);
  // The gate refuses to hand out a live account on the wrong chain.
  await assert.rejects(session.requireLiveAccount(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "wrong-network");
    return true;
  });
});

test("wrong-network recovery: user-triggered switchNetwork verifies and connects", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const session = createWalletSessionController(sdk);
  await session.restore();
  assert.equal(session.getState().status, "wrong-network");
  const live = await session.switchNetwork();
  assert.equal(live.chainId, EXPECTED_CHAIN);
  assert.equal(session.getState().status, "connected");
});

test("restore(): no session restores as disconnected; a locked wallet restores as locked", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  const session = createWalletSessionController(sdk);
  assert.equal((await session.restore()).status, "disconnected");
  assert.equal(session.getState().error, null);

  sdk.accountFailureType = "WALLET_LOCKED";
  assert.equal((await session.restore()).status, "locked");
  assert.match(session.getState().error ?? "", /locked/i);
  assert.equal(describeWalletState(session.getState()).title, "Adena is locked");
});

test("requireLiveAccount() always reads live — never a saved address", async () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  const first = await session.requireLiveAccount();
  assert.equal(first.address, ADDR_A);
  // The user switches accounts in the extension; the next write must
  // see the new address, not anything cached.
  sdk.account = { address: ADDR_B, chainId: EXPECTED_CHAIN };
  const second = await session.requireLiveAccount();
  assert.equal(second.address, ADDR_B);
  assert.equal(session.getState().address, ADDR_B);
});

test("requireLiveAccount() refuses when the account disappears", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  const session = createWalletSessionController(sdk);
  await assert.rejects(session.requireLiveAccount(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "no-account");
    return true;
  });
  assert.equal(session.getState().status, "disconnected");
});

test("account-change reconcile: listener re-fetches address AND chain together", async () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  await session.restore();
  assert.equal(session.getState().address, ADDR_A);
  assert.equal(session.attachChangeListeners(), true);
  assert.equal(session.attachChangeListeners(), false, "registered once only");

  // The user switches account AND network in the extension at once.
  sdk.account = { address: ADDR_B, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const beforeAccountCalls = sdk.getAccountCalls;
  const beforeNetworkCalls = sdk.getNetworkCalls;
  sdk.emitAccount(ADDR_B);
  await tick(20);
  assert.equal(session.getState().address, ADDR_B);
  assert.equal(session.getState().chainId, WRONG_CHAIN);
  assert.equal(session.getState().status, "wrong-network");
  assert.ok(sdk.getAccountCalls > beforeAccountCalls, "account re-read");
  assert.ok(sdk.getNetworkCalls > beforeNetworkCalls, "network re-read together");
});

test("network-change reconcile clears a stale wrong-network error", async () => {
  const sdk = new FakeSdk();
  sdk.account = { address: ADDR_A, chainId: WRONG_CHAIN };
  sdk.networkChainId = WRONG_CHAIN;
  const session = createWalletSessionController(sdk);
  await session.restore();
  assert.equal(session.getState().status, "wrong-network");
  assert.ok(session.getState().error);

  const seen: string[] = [];
  session.subscribe((state) => seen.push(state.status));
  sdk.account = { address: ADDR_A, chainId: EXPECTED_CHAIN };
  sdk.networkChainId = EXPECTED_CHAIN;
  session.attachChangeListeners();
  sdk.emitNetwork(EXPECTED_CHAIN);
  await tick(20);
  assert.equal(session.getState().status, "connected");
  assert.equal(session.getState().error, null, "stale error cleared");
  assert.ok(seen.includes("connected"), "subscribers notified (invalidation signal)");
});

test("account-change to no account disconnects", async () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  await session.restore();
  assert.equal(session.getState().status, "connected");
  session.attachChangeListeners();
  sdk.account = null;
  sdk.emitAccount("");
  await tick(20);
  assert.equal(session.getState().status, "disconnected");
  assert.equal(session.getState().address, null);
});

test("focus reconciliation is throttled and never runs while disconnected", async () => {
  let nowMs = 1_000_000;
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk, {
    reconcileThrottleMs: 5_000,
    now: () => nowMs,
  });
  // Disconnected: focus must not probe the extension.
  await session.maybeReconcileOnFocus();
  assert.equal(sdk.getAccountCalls, 0);

  await session.restore();
  const callsAfterRestore = sdk.getAccountCalls;
  await session.maybeReconcileOnFocus();
  assert.equal(sdk.getAccountCalls, callsAfterRestore + 1, "first focus reconciles");
  await session.maybeReconcileOnFocus();
  assert.equal(
    sdk.getAccountCalls,
    callsAfterRestore + 1,
    "second focus inside the throttle window is skipped",
  );
  nowMs += 5_001;
  await session.maybeReconcileOnFocus();
  assert.equal(
    sdk.getAccountCalls,
    callsAfterRestore + 2,
    "focus after the throttle window reconciles again",
  );
});

test("focus reconciliation is a no-op outside a browser", () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  assert.equal(session.startFocusReconciliation(), false);
});

test("disconnect() clears the session and documents that the extension authorisation survives", () => {
  const sdk = new FakeSdk();
  const session = createWalletSessionController(sdk);
  assert.equal(session.disconnect().status, "disconnected");
  assert.equal(sdk.disconnectCalls, 1);
  assert.equal(session.getState().address, null);
  assert.equal(session.getState().canSign, false);
  assert.match(DISCONNECT_NOTE, /still lists BountyRail as an authorised site/);
  assert.match(DISCONNECT_NOTE, /remove BountyRail in the Adena extension/);
});

test("connect() rejected in the extension lands in the rejected state", async () => {
  const sdk = new FakeSdk();
  sdk.account = null;
  // Popup "approves" but the account never appears: getAccount keeps
  // failing, as after a rejection/dismissal.
  sdk.accountThrows = true;
  const session = createWalletSessionController(sdk);
  await assert.rejects(session.connect(), (err: unknown) => {
    assert.ok(err instanceof WalletSessionError);
    assert.equal(err.reason, "rejected");
    return true;
  });
  assert.equal(session.getState().status, "rejected");
  assert.equal(describeWalletState(session.getState()).actionLabel, "Try again");
});

test("describeWalletState gives every state distinct copy", () => {
  const statuses = [
    "unavailable",
    "disconnected",
    "connecting",
    "connected",
    "wrong-network",
    "locked",
    "rejected",
    "timed-out",
    "error",
  ] as const;
  const titles = new Set<string>();
  for (const status of statuses) {
    const copy = describeWalletState({
      status,
      address: status === "connected" ? ADDR_A : null,
      chainId: status === "wrong-network" ? WRONG_CHAIN : EXPECTED_CHAIN,
      error: status === "error" ? "boom" : null,
      canSign: status === "connected",
      lastVerifiedAt: null,
    });
    assert.ok(copy.title.length > 0, `${status} needs a title`);
    assert.ok(copy.body.length > 0, `${status} needs a body`);
    titles.add(copy.title);
  }
  assert.equal(titles.size, statuses.length, "titles must be distinct per state");
});
