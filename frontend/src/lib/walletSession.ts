// Wallet session controller (blueprint §3, P0 Wallet Reliability).
//
// `adena.ts` owns the raw SDK calls and message builders; this module owns
// the *session*: what state the wallet is in, whether a connect is already
// running, whether the popup promise is still alive, and whether the
// address + chain the UI shows were actually read live from the extension.
//
// Why a separate controller: the SDK (@adena-wallet/sdk 0.1.3) has three
// failure modes that used to leak straight into the UI —
//   - `connectWallet()`'s establish popup promise can never resolve on a
//     slow phone even though Adena records the site as connected, so the
//     UI spun forever with no way out;
//   - nothing stopped two callers opening two establish dialogs at once;
//   - `ensureNetwork()` trusted the switch call's own success instead of
//     re-reading the network, so a stale chain ID could survive a switch.
// The controller fixes all three and adds the state model the pages need:
// unavailable / disconnected / connecting / connected / wrong-network /
// locked / rejected / timed-out / error.
//
// Design notes:
// - The controller talks to the extension only through the `WalletSdkPort`
//   interface (structurally satisfied by the real `AdenaSDK`). Tests inject
//   a fake; production passes `getSdk()` from `./adena`.
// - A saved address (localStorage, `WalletProvider`) is only ever a hint:
//   every method that reports an address first reads `getAccount()` live,
//   and `requireLiveAccount()` exists so write paths can re-verify the
//   signer immediately before building a transaction. Nothing here reads
//   storage, and nothing here trusts a stored address.
// - Nothing in this module ever opens a popup except `connect()` (and the
//   user-triggered `switchNetwork()`): silent restore, reconciliation and
//   the timed-out recovery all use `getAccount()` / `getNetwork()` only.
// - The SDK exposes `onChangeAccount` / `onChangeNetwork` (verified in
//   the 0.1.3 source: they register `adena.On("changedAccount" |`
//   `"changedNetwork")` on the extension). The SDK offers no unsubscribe
//   for them, so each controller registers them at most once for its
//   lifetime. Focus / visibilitychange reconciliation is the fallback for
//   any event the extension does not deliver, and it is throttled.
// - `disconnect()` only clears this site's session: calling the SDK's
//   `disconnectWallet()` does NOT revoke the extension's site
//   authorisation. See DISCONNECT_NOTE — the UI must explain that.
import { GNO_CHAIN_ID, GNO_RPC_URL } from "./config";

/** Live wallet account: an address on a chain, both read from the extension. */
export interface WalletAccount {
  address: string;
  chainId: string;
}

export type WalletSessionStatus =
  | "unavailable"
  | "disconnected"
  | "connecting"
  | "connected"
  | "wrong-network"
  | "locked"
  | "rejected"
  | "timed-out"
  | "error";

/** Machine-readable reason a session operation failed. */
export type WalletFailureReason =
  | "not-installed"
  | "rejected"
  | "locked"
  | "timed-out"
  | "wrong-network"
  | "no-account"
  | "network-error"
  | "unknown";

export interface WalletSessionState {
  status: WalletSessionStatus;
  /** Live address, or null when no live account has been confirmed. */
  address: string | null;
  /** Live chain ID, or null when the network has never been read. */
  chainId: string | null;
  /** Human-readable message for the current status, or null. */
  error: string | null;
  /** True only when status is "connected" — the only state that may sign. */
  canSign: boolean;
  /** ms epoch of the last live account + network confirmation, or null. */
  lastVerifiedAt: number | null;
}

export class WalletSessionError extends Error {
  readonly reason: WalletFailureReason;
  constructor(reason: WalletFailureReason, message: string) {
    super(message);
    this.name = "WalletSessionError";
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------
// SDK port (structural: the real AdenaSDK satisfies it, fakes implement it)
// ---------------------------------------------------------------------------

/** Minimal shape of an SDK account / network / void response. */
export interface WalletSdkAccountResponse {
  status: "success" | "failure";
  type?: string;
  message?: string;
  data?: { address?: string; chainId?: string } | null;
}

export interface WalletSdkNetworkResponse {
  status: "success" | "failure";
  type?: string;
  message?: string;
  data?: { chainId?: string } | null;
}

export interface WalletSdkVoidResponse {
  status: "success" | "failure";
  type?: string;
  message?: string;
  data?: unknown;
}

export interface WalletSdkPort {
  getAccount(): Promise<WalletSdkAccountResponse>;
  getNetwork(): Promise<WalletSdkNetworkResponse>;
  connectWallet(): Promise<void>;
  switchNetwork(options: { chainId: string }): Promise<WalletSdkVoidResponse>;
  addNetwork(options: {
    chainId: string;
    chainName: string;
    rpcUrl: string;
  }): Promise<WalletSdkVoidResponse>;
  disconnectWallet(): void;
  onChangeAccount(options: {
    callback: (address: string) => void;
  }): void;
  onChangeNetwork(options: {
    callback: (chainId: string) => void;
  }): void;
}

export interface WalletSessionOptions {
  /** Chain the app requires. Defaults to GNO_CHAIN_ID from config. */
  expectedChainId?: string;
  /**
   * How long the establish popup (and the fast-path getAccount) may run
   * before the session is "timed-out". Default 30s: long enough for a
   * slow phone approval, short enough that a hung popup never spins
   * forever. The timed-out state offers a no-popup recovery check.
   */
  connectTimeoutMs?: number;
  /** Minimum gap between focus-triggered reconciliations. Default 5s. */
  reconcileThrottleMs?: number;
  /**
   * Maps an SDK failure `type` to a human-readable message. Defaults to
   * a small built-in map; production passes `describeWalletFailure`
   * from `./adena` so the wording stays in one place.
   */
  describeFailure?: (type: string | undefined, fallback: string) => string;
  /** Clock, injectable for tests. Defaults to Date.now. */
  now?: () => number;
}

export const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
export const DEFAULT_RECONCILE_THROTTLE_MS = 5_000;

/**
 * App-side disconnect does NOT revoke the extension's site authorisation:
 * Adena keeps listing BountyRail as an authorised site until the user
 * removes it in the extension. Show this wherever the UI offers Disconnect.
 */
export const DISCONNECT_NOTE =
  "Disconnecting here only clears this site's session — Adena still lists BountyRail as an authorised site. To revoke access completely, remove BountyRail in the Adena extension.";

const FALLBACK_FAILURE_MESSAGES: Record<string, string> = {
  CONNECTION_REJECTED:
    "Connection request was rejected in Adena — approve the connection in the extension and try again.",
  SWITCH_NETWORK_REJECTED:
    "Network switch was rejected in Adena — approve the switch and try again.",
  ADD_NETWORK_REJECTED:
    "Adding the network was rejected in Adena — approve it and try again.",
  WALLET_LOCKED:
    "Adena wallet is locked — unlock it in the extension and try again.",
  NOT_CONNECTED: "Adena is not connected — connect the wallet first.",
  NO_ACCOUNT: "Adena returned no account — unlock the wallet and try again.",
  NETWORK_TIMEOUT:
    "Adena timed out talking to the network — check the connection and try again.",
};

export function describeSessionFailure(
  type: string | undefined,
  fallback: string,
): string {
  if (type && FALLBACK_FAILURE_MESSAGES[type]) {
    return FALLBACK_FAILURE_MESSAGES[type];
  }
  return fallback;
}

export function wrongNetworkMessage(
  chainId: string | null,
  expectedChainId: string = GNO_CHAIN_ID,
): string {
  return `Adena is on ${chainId ?? "an unknown network"} — BountyRail needs ${expectedChainId}. Signing is paused until you switch networks.`;
}

// ---------------------------------------------------------------------------
// UI copy: one distinct title/body/action per state
// ---------------------------------------------------------------------------

export interface WalletStateCopy {
  title: string;
  body: string;
  /** Label for the state's recovery action, when it has one. */
  actionLabel?: string;
}

/**
 * Distinct copy for every session state, so the UI never shows a generic
 * "something went wrong" for a wrong network, a lock, or a timeout.
 * `state.chainId` is interpolated for wrong-network; the expected chain
 * comes from config unless overridden.
 */
export function describeWalletState(
  state: WalletSessionState,
  expectedChainId: string = GNO_CHAIN_ID,
): WalletStateCopy {
  switch (state.status) {
    case "unavailable":
      return {
        title: "Adena isn't installed",
        body: "Install the Adena extension and create or import a wallet to use BountyRail.",
        actionLabel: "Get Adena",
      };
    case "disconnected":
      return {
        title: "Wallet disconnected",
        body: "Connect Adena to create bounties, submit work and approve payments.",
        actionLabel: "Connect Adena",
      };
    case "connecting":
      return {
        title: "Connecting to Adena…",
        body: "Approve the connection in the Adena extension. If the approval window never appears, this times out instead of spinning forever.",
      };
    case "connected":
      return {
        title: "Connected",
        body: `Your Adena wallet is connected on ${expectedChainId}.`,
      };
    case "wrong-network":
      return {
        title: "Wrong network",
        body: wrongNetworkMessage(state.chainId, expectedChainId),
        actionLabel: `Switch to ${expectedChainId}`,
      };
    case "locked":
      return {
        title: "Adena is locked",
        body: "Unlock your wallet in the Adena extension, then try again.",
      };
    case "rejected":
      return {
        title: "Connection rejected",
        body: state.error ??
          "The connection request was rejected in Adena. Approve it in the extension and try again.",
        actionLabel: "Try again",
      };
    case "timed-out":
      return {
        title: "Adena didn't respond",
        body: "The connection request timed out — the approval may still have gone through in the extension. Check the connection again; this does not open another popup.",
        actionLabel: "Check connection again",
      };
    case "error":
      return {
        title: "Something went wrong",
        body: state.error ?? "The wallet could not be reached. Try again.",
        actionLabel: "Try again",
      };
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  error: WalletSessionError,
): Promise<T> {
  // The race subscribes to `promise`, so a late rejection is observed
  // and cannot surface as an unhandled rejection.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(error), ms);
  });
  return Promise.race([promise, timeout]).finally(() => {
    clearTimeout(timer);
  });
}

interface LiveSession {
  account: WalletAccount | null;
  /** SDK failure type from the last getAccount, e.g. WALLET_LOCKED. */
  accountFailureType?: string;
  chainId: string | null;
}

const INITIAL_STATE: WalletSessionState = {
  status: "disconnected",
  address: null,
  chainId: null,
  error: null,
  canSign: false,
  lastVerifiedAt: null,
};

export class WalletSessionController {
  private readonly sdk: WalletSdkPort;
  private readonly expectedChainId: string;
  private readonly connectTimeoutMs: number;
  private readonly reconcileThrottleMs: number;
  private readonly describeFailure: (
    type: string | undefined,
    fallback: string,
  ) => string;
  private readonly now: () => number;

  private state: WalletSessionState = { ...INITIAL_STATE };
  private listeners = new Set<(state: WalletSessionState) => void>();
  /** In-flight connect — concurrent callers share one popup. */
  private connectFlight: Promise<WalletAccount> | null = null;
  /** In-flight reconcile — change events arriving in a burst share one read. */
  private reconcileFlight: Promise<WalletSessionState> | null = null;
  private changeListenersAttached = false;
  private focusListenersAttached = false;
  private lastFocusReconcileAt = 0;
  /** Last reconcile trigger ("account-change" | "network-change" | "focus"), for diagnostics. */
  private lastReconcileReason: string | null = null;

  private readonly handleWindowFocus = (): void => {
    void this.maybeReconcileOnFocus();
  };
  private readonly handleVisibilityChange = (): void => {
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "visible"
    ) {
      void this.maybeReconcileOnFocus();
    }
  };

  constructor(sdk: WalletSdkPort, options: WalletSessionOptions = {}) {
    this.sdk = sdk;
    this.expectedChainId = options.expectedChainId ?? GNO_CHAIN_ID;
    this.connectTimeoutMs =
      options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
    this.reconcileThrottleMs =
      options.reconcileThrottleMs ?? DEFAULT_RECONCILE_THROTTLE_MS;
    this.describeFailure =
      options.describeFailure ?? describeSessionFailure;
    this.now = options.now ?? Date.now;
  }

  // -- state ---------------------------------------------------------------

  getState(): WalletSessionState {
    return this.state;
  }

  /**
   * Subscribe to state changes. Returns an unsubscribe function. This is
   * the invalidation signal for account-scoped data: any state change
   * (address, chain, disconnect, wrong-network) notifies subscribers, so
   * pages can refetch whatever they cached per account.
   */
  subscribe(cb: (state: WalletSessionState) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private setState(
    patch: Partial<Omit<WalletSessionState, "canSign">>,
  ): void {
    const merged: WalletSessionState = { ...this.state, ...patch };
    merged.canSign = merged.status === "connected";
    this.state = merged;
    for (const cb of [...this.listeners]) cb(this.state);
  }

  // -- live reads (never open a popup) --------------------------------------

  /**
   * One getAccount() attempt. Returns the account, or null when the site
   * is not connected (or the wallet is locked). Never throws, never opens
   * a popup. The failure `type` is kept so callers can tell a lock
   * (WALLET_LOCKED) from a plain not-connected.
   */
  private async tryGetAccount(): Promise<{
    account: WalletAccount | null;
    failureType?: string;
  }> {
    try {
      const res = await this.sdk.getAccount();
      if (res.status === "success" && res.data?.address) {
        return {
          account: {
            address: res.data.address,
            chainId: res.data.chainId ?? "",
          },
        };
      }
      return { account: null, failureType: res.type };
    } catch {
      // getAccount() throws "not connect wallet" when the connection
      // state never reached CONNECTED (rejected / popup dismissed /
      // locked) — that is a "no account" answer, not a crash.
      return { account: null, failureType: "NOT_CONNECTED" };
    }
  }

  /** One getNetwork() attempt. Throws WalletSessionError on any failure. */
  private async tryGetNetwork(): Promise<{ chainId: string }> {
    let res: WalletSdkNetworkResponse;
    try {
      res = await this.sdk.getNetwork();
    } catch (err) {
      throw new WalletSessionError(
        "network-error",
        `Adena could not report its network: ${err instanceof Error ? err.message : String(err)} — unlock the wallet and try again.`,
      );
    }
    if (res.status !== "success" || !res.data?.chainId) {
      throw new WalletSessionError(
        "network-error",
        this.describeFailure(
          res.type,
          `Adena could not report its network: ${res.message || res.type}`,
        ),
      );
    }
    return { chainId: res.data.chainId };
  }

  /**
   * Read account AND network together, live from the extension. The two
   * reads are one logical snapshot: an account change and a network
   * change that land together must never leave a stale chainId behind.
   */
  private async fetchLiveSession(): Promise<LiveSession> {
    const [accountPart, networkPart] = await Promise.all([
      this.tryGetAccount(),
      this.tryGetNetwork(),
    ]);
    return {
      account: accountPart.account,
      accountFailureType: accountPart.failureType,
      chainId: networkPart.chainId,
    };
  }

  /** Fold a live snapshot into state, clearing stale errors on success. */
  private applyLiveSession(live: LiveSession): void {
    if (!live.account) {
      if (live.accountFailureType === "WALLET_LOCKED") {
        this.setState({
          status: "locked",
          address: null,
          chainId: live.chainId,
          error: this.describeFailure(
            "WALLET_LOCKED",
            "Adena wallet is locked — unlock it in the extension and try again.",
          ),
        });
      } else {
        this.setState({
          status: "disconnected",
          address: null,
          chainId: live.chainId,
          error: null,
        });
      }
      return;
    }
    if (live.chainId !== this.expectedChainId) {
      this.setState({
        status: "wrong-network",
        address: live.account.address,
        chainId: live.chainId,
        error: wrongNetworkMessage(live.chainId, this.expectedChainId),
      });
      return;
    }
    this.setState({
      status: "connected",
      address: live.account.address,
      chainId: live.chainId,
      error: null,
      lastVerifiedAt: this.now(),
    });
  }

  // -- connect ---------------------------------------------------------------

  /**
   * Connect the wallet. Single-flight: concurrent callers share one
   * establish popup and one promise. Fast path first (getAccount, no
   * popup); the popup only opens when the site is genuinely not
   * connected. The establish step is bounded by `connectTimeoutMs` — on
   * timeout the state is "timed-out" and the caller can recover with
   * `retryConnectionCheck()`, which never opens a popup. After the
   * account is known the network is ensured and BOTH are re-read live
   * before the state becomes "connected".
   */
  async connect(): Promise<WalletAccount> {
    if (this.connectFlight) return this.connectFlight;
    const flight = this.runConnect();
    this.connectFlight = flight;
    try {
      return await flight;
    } finally {
      if (this.connectFlight === flight) this.connectFlight = null;
    }
  }

  private async runConnect(): Promise<WalletAccount> {
    this.setState({ status: "connecting", error: null });
    try {
      const existing = await withTimeout(
        this.tryGetAccount(),
        this.connectTimeoutMs,
        new WalletSessionError(
          "timed-out",
          "Adena didn't respond in time — the approval may still have gone through in the extension. Check the connection again.",
        ),
      );
      if (existing.account) return await this.finishConnect();

      // Not connected yet — open the establish popup via the SDK. This
      // is the step that can hang forever on a slow phone, so it is
      // bounded. If it settles late, after we already timed out, pick
      // the session up without opening another popup.
      const establish = this.sdk.connectWallet();
      void establish
        .then(() => {
          if (this.getState().status === "timed-out") {
            void this.retryConnectionCheck().catch(() => undefined);
          }
        })
        .catch(() => undefined);
      await withTimeout(
        establish,
        this.connectTimeoutMs,
        new WalletSessionError(
          "timed-out",
          "Adena didn't respond in time — the approval may still have gone through in the extension. Check the connection again.",
        ),
      );

      // Post-establish verification, with the same bounded retry loop
      // adena.ts used: on a slow phone the extension can record the
      // approval a beat after addEstablish resolves.
      const { account, failureType } =
        await this.pollAccountAfterEstablish();
      if (!account) {
        throw new WalletSessionError(
          failureType === "WALLET_LOCKED" ? "locked" : "rejected",
          this.describeFailure(
            failureType,
            "Adena did not connect — the request may have been rejected, or the wallet may be locked. Approve the connection in the extension and try again.",
          ),
        );
      }
      return await this.finishConnect();
    } catch (err) {
      throw this.failFromError(err);
    }
  }

  private async pollAccountAfterEstablish(): Promise<{
    account: WalletAccount | null;
    failureType?: string;
  }> {
    let lastType: string | undefined;
    for (let attempt = 0; attempt < 3; attempt++) {
      let res: WalletSdkAccountResponse;
      try {
        res = await this.sdk.getAccount();
      } catch {
        return { account: null, failureType: "NOT_CONNECTED" };
      }
      lastType = res.type;
      if (res.status === "success" && res.data?.address) {
        return {
          account: {
            address: res.data.address,
            chainId: res.data.chainId ?? "",
          },
          failureType: lastType,
        };
      }
      if (attempt < 2) await sleep(300);
    }
    return { account: null, failureType: lastType };
  }

  /**
   * Finish a connect: ensure the network (switching if the user is on
   * the wrong chain — a connect is a user-initiated action, so a switch
   * prompt is acceptable here, unlike silent restore), then re-read
   * account AND network live. "connected" is only set after both
   * confirm: a live address plus the expected chain. The pre-switch
   * address is never used: if the post-switch read finds no live
   * account, the connect fails instead of signing as a stale address.
   */
  private async finishConnect(): Promise<WalletAccount> {
    const live = await this.ensureNetworkInternal();
    if (!live.address) {
      // Network is right but no live account could be re-read — never
      // sign on the pre-switch address.
      throw new WalletSessionError(
        "no-account",
        "Adena returned no account — unlock the wallet and try again.",
      );
    }
    const verified: WalletAccount = {
      address: live.address,
      chainId: live.chainId,
    };
    this.setState({
      status: "connected",
      address: verified.address,
      chainId: verified.chainId,
      error: null,
      lastVerifiedAt: this.now(),
    });
    return verified;
  }

  /**
   * No-popup recovery for the "timed-out" state (and usable any time):
   * re-checks the live account + network only. If Adena recorded the
   * approval while the popup promise hung, this picks the session up.
   * Never opens a popup.
   */
  async retryConnectionCheck(): Promise<WalletAccount> {
    const live = await this.fetchLiveSession();
    if (!live.account) {
      if (live.accountFailureType === "WALLET_LOCKED") {
        this.applyLiveSession(live);
        throw new WalletSessionError(
          "locked",
          this.describeFailure(
            "WALLET_LOCKED",
            "Adena wallet is locked — unlock it in the extension and try again.",
          ),
        );
      }
      this.setState({
        status: "rejected",
        address: null,
        chainId: live.chainId,
        error:
          "Adena still shows no connected account — approve the connection in the extension and try again.",
      });
      throw new WalletSessionError(
        "rejected",
        "Adena still shows no connected account — approve the connection in the extension and try again.",
      );
    }
    if (live.chainId !== this.expectedChainId) {
      this.applyLiveSession(live);
      throw new WalletSessionError(
        "wrong-network",
        wrongNetworkMessage(live.chainId, this.expectedChainId),
      );
    }
    this.applyLiveSession(live);
    return { address: live.account.address, chainId: live.chainId };
  }

  // -- network ---------------------------------------------------------------

  /**
   * Switch the wallet to the expected chain, adding it first if needed
   * (mirrors the old `ensureNetwork()` flow). The switch call's own
   * success is never trusted: callers must re-read the network
   * afterwards — `ensureNetworkInternal()` does that.
   */
  private async switchToExpectedChain(): Promise<void> {
    const switched = await this.sdk.switchNetwork({
      chainId: this.expectedChainId,
    });
    if (switched.status === "success") return;
    if (switched.type === "UNADDED_NETWORK") {
      const added = await this.sdk.addNetwork({
        chainId: this.expectedChainId,
        chainName:
          this.expectedChainId === "onyx-1"
            ? "Gno Onyx Testnet"
            : "Gno Local Dev",
        rpcUrl: GNO_RPC_URL,
      });
      if (
        added.status !== "success" &&
        added.type !== "NETWORK_ALREADY_EXISTS"
      ) {
        throw new WalletSessionError(
          "wrong-network",
          this.describeFailure(
            added.type,
            `Could not add network ${this.expectedChainId} to Adena: ${added.message || added.type}`,
          ),
        );
      }
      const retry = await this.sdk.switchNetwork({
        chainId: this.expectedChainId,
      });
      if (retry.status !== "success") {
        throw new WalletSessionError(
          "wrong-network",
          this.describeFailure(
            retry.type,
            `Could not switch Adena to ${this.expectedChainId}: ${retry.message || retry.type}`,
          ),
        );
      }
      return;
    }
    throw new WalletSessionError(
      "wrong-network",
      this.describeFailure(
        switched.type,
        `Adena is on an unsupported network; switch it to ${this.expectedChainId} to use BountyRail.`,
      ),
    );
  }

  /**
   * Ensure the expected chain, verified by a fresh live read afterwards.
   * If the chain is still wrong after the switch, the state is
   * "wrong-network" and the call throws — the caller must not proceed
   * on the switch call's word alone.
   */
  private async ensureNetworkInternal(): Promise<{
    address: string | null;
    chainId: string;
  }> {
    let live = await this.fetchLiveSession();
    if (live.chainId !== this.expectedChainId) {
      await this.switchToExpectedChain();
      // Re-fetch BOTH after the switch — never trust the switch response.
      live = await this.fetchLiveSession();
    }
    if (live.chainId !== this.expectedChainId) {
      this.setState({
        status: "wrong-network",
        address: live.account?.address ?? null,
        chainId: live.chainId,
        error: wrongNetworkMessage(live.chainId, this.expectedChainId),
      });
      throw new WalletSessionError(
        "wrong-network",
        wrongNetworkMessage(live.chainId, this.expectedChainId),
      );
    }
    return { address: live.account?.address ?? null, chainId: live.chainId };
  }

  /**
   * Ensure the wallet is on the expected chain, verified by a fresh
   * live read after any switch. Returns the live address (null when no
   * account is connected) and chain. Throws WalletSessionError
   * ("wrong-network" / "network-error") when the chain cannot be
   * confirmed. Keeps controller state in step with the live read.
   */
  async ensureNetwork(): Promise<{
    address: string | null;
    chainId: string;
  }> {
    const live = await this.ensureNetworkInternal();
    if (live.address) {
      this.setState({
        status: "connected",
        address: live.address,
        chainId: live.chainId,
        error: null,
        lastVerifiedAt: this.now(),
      });
    } else if (this.state.status === "wrong-network") {
      this.setState({
        status: "disconnected",
        address: null,
        chainId: live.chainId,
        error: null,
      });
    } else {
      this.setState({ chainId: live.chainId });
    }
    return live;
  }

  /**
   * User-triggered switch to the expected chain (the recovery action
   * for the "wrong-network" state). Same verification as
   * `ensureNetwork()`: the chain is only confirmed by a fresh live read
   * after the switch.
   */
  async switchNetwork(): Promise<{
    address: string | null;
    chainId: string;
  }> {
    return this.ensureNetwork();
  }

  // -- live account gate -----------------------------------------------------

  /**
   * Fetch the live account immediately before a write and return it.
   * A saved address is only a hint — this always reads `getAccount()`
   * + `getNetwork()` from the extension, so a write can never sign as
   * a stale or switched-away address, or on the wrong chain. Throws
   * WalletSessionError ("no-account" / "locked" / "wrong-network" /
   * "network-error") when there is no usable live session. Never opens
   * a popup and never switches networks.
   */
  async requireLiveAccount(): Promise<WalletAccount> {
    const live = await this.fetchLiveSession();
    if (!live.account) {
      this.applyLiveSession(live);
      throw new WalletSessionError(
        live.accountFailureType === "WALLET_LOCKED" ? "locked" : "no-account",
        this.describeFailure(
          live.accountFailureType,
          "Adena returned no account — unlock the wallet and try again.",
        ),
      );
    }
    if (live.chainId !== this.expectedChainId) {
      this.applyLiveSession(live);
      throw new WalletSessionError(
        "wrong-network",
        wrongNetworkMessage(live.chainId, this.expectedChainId),
      );
    }
    this.setState({
      status: "connected",
      address: live.account.address,
      chainId: live.chainId,
      error: null,
      lastVerifiedAt: this.now(),
    });
    return { address: live.account.address, chainId: live.chainId };
  }

  // -- silent restore ----------------------------------------------------------

  /**
   * Silent restore: pick a live session back up without popping the
   * extension. Never opens a popup and never switches networks — a
   * session on the wrong chain restores as "wrong-network" so the UI
   * can offer a user-triggered switch. A missing session restores as
   * "disconnected" (or "locked" when the wallet reports a lock).
   */
  async restore(): Promise<WalletSessionState> {
    const live = await this.fetchLiveSession();
    this.applyLiveSession(live);
    return this.getState();
  }

  // -- disconnect --------------------------------------------------------------

  /**
   * App-side disconnect: clears this site's session only. The
   * extension keeps BountyRail authorised — see DISCONNECT_NOTE.
   */
  disconnect(): WalletSessionState {
    try {
      this.sdk.disconnectWallet();
    } catch {
      // Already disconnected.
    }
    this.setState({
      status: "disconnected",
      address: null,
      chainId: null,
      error: null,
      lastVerifiedAt: null,
    });
    return this.getState();
  }

  // -- reconciliation ----------------------------------------------------------

  /**
   * Register the SDK's account / network change listeners. The SDK
   * offers no unsubscribe for these, so each controller registers them
   * at most once for its lifetime; repeated calls return false. A
   * change event carries only the new value, so the handler re-fetches
   * account AND network together, clears stale errors, and notifies
   * subscribers (the invalidation signal for account-scoped data).
   * Registration failure is swallowed — connect + writes still work.
   */
  attachChangeListeners(): boolean {
    if (this.changeListenersAttached) return false;
    try {
      this.sdk.onChangeAccount({
        callback: () => {
          void this.reconcile("account-change").catch(() => undefined);
        },
      });
      this.sdk.onChangeNetwork({
        callback: () => {
          void this.reconcile("network-change").catch(() => undefined);
        },
      });
    } catch {
      return false;
    }
    this.changeListenersAttached = true;
    return true;
  }

  /**
   * Re-read account + network live and fold the result into state.
   * Single-flight across concurrent callers. Skipped while a connect
   * is in flight so a change event cannot clobber the connect flow.
   * `reason` is recorded as the last reconcile trigger for diagnostics.
   */
  async reconcile(reason: string): Promise<WalletSessionState> {
    this.lastReconcileReason = reason;
    if (this.connectFlight) return this.getState();
    if (this.reconcileFlight) return this.reconcileFlight;
    const flight = this.runReconcile();
    this.reconcileFlight = flight;
    try {
      return await flight;
    } finally {
      if (this.reconcileFlight === flight) this.reconcileFlight = null;
    }
  }

  private async runReconcile(): Promise<WalletSessionState> {
    const live = await this.fetchLiveSession();
    this.applyLiveSession(live);
    return this.getState();
  }

  /**
   * Throttled reconciliation for tab focus / visibility changes — the
   * fallback for any account or network change the extension events do
   * not deliver. Only runs while a live session exists (connected or
   * wrong-network); never opens a popup; at most once per
   * `reconcileThrottleMs`.
   */
  async maybeReconcileOnFocus(): Promise<void> {
    const status = this.state.status;
    if (status !== "connected" && status !== "wrong-network") return;
    const nowMs = this.now();
    if (nowMs - this.lastFocusReconcileAt < this.reconcileThrottleMs) {
      return;
    }
    this.lastFocusReconcileAt = nowMs;
    await this.reconcile("focus").catch(() => undefined);
  }

  /**
   * Wire focus / visibilitychange reconciliation. No-op outside a
   * browser. Returns false when already wired or unavailable.
   */
  startFocusReconciliation(): boolean {
    if (
      typeof window === "undefined" ||
      typeof document === "undefined" ||
      this.focusListenersAttached
    ) {
      return false;
    }
    window.addEventListener("focus", this.handleWindowFocus);
    document.addEventListener("visibilitychange", this.handleVisibilityChange);
    this.focusListenersAttached = true;
    return true;
  }

  stopFocusReconciliation(): void {
    if (!this.focusListenersAttached) return;
    if (typeof window !== "undefined") {
      window.removeEventListener("focus", this.handleWindowFocus);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener(
        "visibilitychange",
        this.handleVisibilityChange,
      );
    }
    this.focusListenersAttached = false;
  }

  /** Remove focus listeners and subscribers. Change listeners cannot be unregistered (the SDK offers no off) — see attachChangeListeners. */
  dispose(): void {
    this.stopFocusReconciliation();
    this.listeners.clear();
  }

  // -- error mapping -----------------------------------------------------------

  private failFromError(err: unknown): WalletSessionError {
    if (err instanceof WalletSessionError) {
      switch (err.reason) {
        case "timed-out":
          this.setState({ status: "timed-out", error: err.message });
          break;
        case "locked":
          this.setState({ status: "locked", error: err.message });
          break;
        case "rejected":
        case "no-account":
          this.setState({ status: "rejected", error: err.message });
          break;
        case "wrong-network":
          // The chain is still wrong: signing stays blocked. (When the
          // failure was detected by a fresh re-read, the state was
          // already set to wrong-network with the live chainId; this
          // only fills in the state for the switch-rejected path.)
          this.setState({ status: "wrong-network", error: err.message });
          break;
        case "network-error":
        case "unknown":
        case "not-installed":
          this.setState({ status: "error", error: err.message });
          break;
      }
      return err;
    }
    const sessionErr = new WalletSessionError(
      "unknown",
      err instanceof Error ? err.message : String(err),
    );
    this.setState({ status: "error", error: sessionErr.message });
    return sessionErr;
  }
}

/** Create a session controller for an SDK instance (real or fake). */
export function createWalletSessionController(
  sdk: WalletSdkPort,
  options: WalletSessionOptions = {},
): WalletSessionController {
  return new WalletSessionController(sdk, options);
}
