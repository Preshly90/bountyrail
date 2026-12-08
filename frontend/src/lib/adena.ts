// Adena wallet integration (extension, @adena-wallet/sdk 0.1.3).
//
// Connection and signing go through the official SDK; the contract call
// itself is a standard Gno MsgCall, identical in shape to the
// `gnokey maketx call` invocations verified against local gnodev:
//   { type: "/vm.m_call", value: { caller, send: "", max_deposit: "",
//     pkg_path, func, args } }
// Gas verified on gnodev: see GAS_WANTED / GAS_FEE_UGNOT in ./config.ts
// (measured per call in the Phase 2 + Phase 3 probes; the release is the
// most expensive at 5,183,156 gas, which exceeded the old 5M cap).
import {
  AdenaSDK,
  BroadcastType,
  TransactionBuilder,
  makeMsgCallMessage,
} from "@adena-wallet/sdk";
import type { TransactionMessage } from "@adena-wallet/sdk";
import { GAS_FEE_UGNOT, GAS_WANTED, REALM_PATH } from "./config";
import { extractRealmError } from "./gno";
import {
  createWalletSessionController,
  WalletSessionError,
  type WalletAccount,
  type WalletSessionController,
} from "./walletSession";

export type { WalletAccount };

// Gas constants are part of this module's public contract (tests assert them).
export { GAS_FEE_UGNOT, GAS_WANTED };

export class AdenaNotInstalledError extends Error {
  constructor() {
    super(
      "Adena wallet is not installed in this browser. Install the extension from https://adena.app/ and create or import a wallet first.",
    );
    this.name = "AdenaNotInstalledError";
  }
}

export class AdenaRejectedError extends Error {
  constructor(message = "Transaction rejected in the Adena wallet.") {
    super(message);
    this.name = "AdenaRejectedError";
  }
}

/**
 * Human-readable messages for the Adena SDK's WalletResponse `type`
 * values (WalletResponseType in @adena-wallet/sdk 0.1.3). Anything not
 * listed falls through to the caller's fallback — never invent a reason
 * for a failure type we have not seen.
 */
const WALLET_FAILURE_MESSAGES: Record<string, string> = {
  CONNECTION_REJECTED:
    "Connection request was rejected in Adena — approve the connection in the extension and try again.",
  SWITCH_NETWORK_REJECTED:
    "Network switch was rejected in Adena — approve the switch and try again.",
  ADD_NETWORK_REJECTED:
    "Adding the network was rejected in Adena — approve it and try again.",
  TRANSACTION_REJECTED: "Transaction rejected in the Adena wallet.",
  SIGN_REJECTED: "Signature request was rejected in Adena.",
  WALLET_LOCKED:
    "Adena wallet is locked — unlock it in the extension and try again.",
  NOT_CONNECTED: "Adena is not connected — connect the wallet first.",
  NO_ACCOUNT: "Adena returned no account — unlock the wallet and try again.",
  NETWORK_TIMEOUT:
    "Adena timed out talking to the network — check the connection and try again.",
};

export function describeWalletFailure(
  type: string | undefined,
  fallback: string,
): string {
  if (type && WALLET_FAILURE_MESSAGES[type]) return WALLET_FAILURE_MESSAGES[type];
  return fallback;
}

/** True for failure types the user can resolve by acting in the extension. */
export function isWalletRejection(type: string | undefined): boolean {
  return (
    !!type &&
    (type.endsWith("_REJECTED") ||
      type === "WALLET_LOCKED" ||
      type === "NOT_CONNECTED")
  );
}

export class AdenaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdenaError";
  }
}

export function isAdenaInstalled(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof (window as unknown as { adena?: unknown }).adena !== "undefined"
  );
}

/**
 * Wait for the Adena provider to appear, polling `isAdenaInstalled()`.
 *
 * Why this exists: Mises Browser injects `window.adena` asynchronously
 * after page load, so a single check at mount can run before the
 * provider exists and wrongly conclude it is absent (that is what the
 * 2026-12-08 regression did — the header showed "Get Adena" on a phone
 * that had Adena). Callers must not decide "not installed" from one
 * mount-time read; they wait out a grace window first.
 *
 * Resolves `true` the moment the provider is present, `false` when
 * `timeoutMs` elapses with no provider, and `false` immediately when
 * aborted via `signal` (or when there is no `window` at all, e.g. SSR).
 * Never throws and never opens a popup.
 */
export function waitForAdenaInstalled(
  timeoutMs = 10_000,
  intervalMs = 250,
  signal?: AbortSignal,
): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (isAdenaInstalled()) return Promise.resolve(true);
  return new Promise<boolean>((resolve) => {
    let settled = false;
    const settle = (value: boolean) => {
      if (settled) return;
      settled = true;
      window.clearInterval(timer);
      window.clearTimeout(deadline);
      resolve(value);
    };
    const timer = window.setInterval(() => {
      if (isAdenaInstalled()) settle(true);
    }, intervalMs);
    const deadline = window.setTimeout(() => settle(false), timeoutMs);
    signal?.addEventListener(
      "abort",
      () => settle(false),
      { once: true },
    );
  });
}

let sdk: AdenaSDK | null = null;

export function getSdk(): AdenaSDK {
  if (!sdk) sdk = AdenaSDK.createAdenaWallet();
  return sdk;
}

// ---------------------------------------------------------------------------
// Session controller (blueprint §3): connect / ensureNetwork delegate here
// so the timeout, single-flight, re-fetch-after-switch and state model
// live in one place (./walletSession). The exported functions below keep
// their old signatures and error types — only the internals changed.
// ---------------------------------------------------------------------------

let defaultSession: WalletSessionController | null = null;

/**
 * The shared session controller behind connectWallet()/ensureNetwork().
 * Pages adopting the full state model in wave 2 should use this (or
 * `requireLiveAccount()` before a write) instead of calling the raw SDK.
 */
export function getWalletSession(): WalletSessionController {
  if (!defaultSession) {
    defaultSession = createWalletSessionController(getSdk(), {
      describeFailure: describeWalletFailure,
    });
  }
  return defaultSession;
}

/** Map a controller failure onto this module's historical error types. */
function mapSessionError(err: unknown): Error {
  if (err instanceof WalletSessionError) {
    switch (err.reason) {
      case "rejected":
      case "locked":
      case "no-account":
        return new AdenaRejectedError(err.message);
      default:
        return new AdenaError(err.message);
    }
  }
  return err instanceof Error ? err : new AdenaError(String(err));
}

/**
 * Connect the Adena extension and return the active account.
 *
 * Delegates to the session controller, which keeps the two SDK quirks
 * documented below contained: `connectWallet()` swallows a rejected
 * connection (it resolves instead of throwing) and `isConnected()` is a
 * stub that always fails, so `getAccount()` is the real proof. The
 * controller adds what this function used to lack: a finite timeout on
 * the establish popup (a hung popup used to spin the UI forever — the
 * state becomes "timed-out" with a no-popup recovery check), a
 * single-flight guard so concurrent callers share one popup, and a
 * live re-read of account AND network after any switch, so "connected"
 * is only reported once both confirm.
 *
 * A third quirk (seen live 2026-12-06): on the user's phone the
 * establish popup's `AddEstablish` promise never resolves — the Connect
 * button spins forever — even though Adena records the site as
 * connected. The controller tries `getAccount()` FIRST: when the site is
 * already connected, that returns the address with no popup at all and
 * the hanging establish step is skipped entirely.
 */
export async function connectWallet(): Promise<WalletAccount> {
  if (!isAdenaInstalled()) throw new AdenaNotInstalledError();
  try {
    return await getWalletSession().connect();
  } catch (err) {
    throw mapSessionError(err);
  }
}

/**
 * Fetch the live account immediately before a write. A saved address is
 * only a hint — this always reads `getAccount()` + `getNetwork()` from
 * the extension, so a write can never sign as a stale or switched-away
 * address, or on the wrong chain. Throws AdenaRejectedError /
 * AdenaError when there is no usable live session. Never opens a popup
 * and never switches networks.
 */
export async function requireLiveAccount(): Promise<WalletAccount> {
  if (!isAdenaInstalled()) throw new AdenaNotInstalledError();
  try {
    return await getWalletSession().requireLiveAccount();
  } catch (err) {
    throw mapSessionError(err);
  }
}

/**
 * Switch the wallet to the configured chain, adding it first if needed.
 * The switch call's own success is never trusted: the controller
 * re-reads the network (and account) live afterwards and throws when
 * the chain is still wrong, so callers must not proceed on the switch
 * call's word alone.
 */
export async function ensureNetwork(): Promise<void> {
  try {
    await getWalletSession().ensureNetwork();
  } catch (err) {
    throw mapSessionError(err);
  }
}

// ---------------------------------------------------------------------------
// Realm calls (pure message construction is unit-tested; signing needs Adena)
// ---------------------------------------------------------------------------

/**
 * Build a MsgCall message for a realm function. Args are all strings.
 * `send` is the coins attached to the call ("<amount>ugnot" or "" for
 * none) — the realm's FundBounty verifies the attached amount against
 * the bounty budget, so a funding call must carry the exact budget here.
 */
export function buildMsgCall(
  caller: string,
  func: string,
  args: string[],
  pkgPath: string = REALM_PATH,
  send = "",
): TransactionMessage {
  return makeMsgCallMessage({
    caller,
    send,
    max_deposit: "",
    pkg_path: pkgPath,
    func,
    args,
  });
}

export function buildCreateBountyCall(
  caller: string,
  input: {
    title: string;
    description: string;
    skills: string;
    budgetUgnot: number;
    deadlineHeight: number;
    criteria: string;
    reviewer: string;
  },
): TransactionMessage {
  return buildMsgCall(caller, "CreateBounty", [
    input.title,
    input.description,
    input.skills,
    String(input.budgetUgnot),
    String(input.deadlineHeight),
    input.criteria,
    input.reviewer,
  ]);
}

export function buildUpdateBountyCall(
  caller: string,
  input: {
    id: number;
    title: string;
    description: string;
    skills: string;
    criteria: string;
    deadlineHeight: number;
  },
): TransactionMessage {
  return buildMsgCall(caller, "UpdateBounty", [
    String(input.id),
    input.title,
    input.description,
    input.skills,
    input.criteria,
    String(input.deadlineHeight),
  ]);
}

export function buildCloseBountyCall(
  caller: string,
  id: number,
): TransactionMessage {
  return buildMsgCall(caller, "CloseBounty", [String(id)]);
}

/**
 * Fund a Draft bounty: the full budget travels with the call as coins
 * ("<budget>ugnot"). The realm verifies the attached amount is exactly
 * the budget before any state changes — underpayment, overpayment and
 * wrong denominations are all rejected on-chain.
 */
export function buildFundBountyCall(
  caller: string,
  id: number,
  budgetUgnot: number,
  pkgPath: string = REALM_PATH,
): TransactionMessage {
  return buildMsgCall(
    caller,
    "FundBounty",
    [String(id)],
    pkgPath,
    `${budgetUgnot}ugnot`,
  );
}

/** Open a Funded bounty for submissions. */
export function buildOpenBountyCall(
  caller: string,
  id: number,
): TransactionMessage {
  return buildMsgCall(caller, "OpenBounty", [String(id)]);
}

/**
 * Release the escrowed reward for an approved submission. Anyone may
 * call it — the payout can only go to the approved developer, and the
 * settlement record makes a second release fail on-chain.
 */
export function buildReleaseRewardCall(
  caller: string,
  submissionId: number,
): TransactionMessage {
  return buildMsgCall(caller, "ReleaseReward", [String(submissionId)]);
}

/** Return a funded bounty's escrow to its owner and close the bounty. */
export function buildRefundBountyCall(
  caller: string,
  id: number,
): TransactionMessage {
  return buildMsgCall(caller, "RefundBounty", [String(id)]);
}

/**
 * Submit work on an open bounty: an evidence content hash and/or a
 * human-readable evidence link. At least one must be non-empty — the
 * realm refuses a submission with neither. The realm also refuses a
 * second live submission from the same developer on the same bounty
 * (a rejected submission is decided, so resubmission after a rejection
 * is allowed).
 */
export function buildSubmitContributionCall(
  caller: string,
  input: { bountyId: number; evidenceHash: string; evidenceRef: string },
): TransactionMessage {
  return buildMsgCall(caller, "SubmitContribution", [
    String(input.bountyId),
    input.evidenceHash,
    input.evidenceRef,
  ]);
}

/**
 * Approve a pending submission with a reason, recorded on-chain.
 * Approval alone never pays — settlement is a separate ReleaseReward
 * call. Only the bounty's authorized reviewer may approve.
 */
export function buildApproveContributionCall(
  caller: string,
  submissionId: number,
  reason: string,
): TransactionMessage {
  return buildMsgCall(caller, "ApproveContribution", [
    String(submissionId),
    reason,
  ]);
}

/**
 * Reject a pending submission with a reason, recorded on-chain.
 * Rejection does not pay and does not release escrow; the bounty stays
 * open for other submissions, and the rejected developer may submit
 * corrected work. Only the bounty's authorized reviewer may reject.
 */
export function buildRejectContributionCall(
  caller: string,
  submissionId: number,
  reason: string,
): TransactionMessage {
  return buildMsgCall(caller, "RejectContribution", [
    String(submissionId),
    reason,
  ]);
}

// ---------------------------------------------------------------------------
// Disputes (Phase 6 challenge process)
// ---------------------------------------------------------------------------

/**
 * Open a dispute on a rejected submission. Only the submission's own
 * developer may call it, and only while the submission is rejected — the
 * realm refuses disputes on pending, approved, disputed or settled
 * submissions, and refuses a second open dispute on the same bounty.
 * Opening a dispute locks the bounty: no release, approve or reject
 * succeeds until the dispute is resolved.
 */
export function buildOpenDisputeCall(
  caller: string,
  submissionId: number,
  reason: string,
): TransactionMessage {
  return buildMsgCall(caller, "OpenDispute", [String(submissionId), reason]);
}

/**
 * Resolve an open dispute. Only the bounty owner (the designated resolver
 * for the MVP) may call it. overturn=false upholds the rejection (the
 * submission goes back to rejected, the bounty to its pre-dispute status,
 * escrow untouched); overturn=true approves the submission with the
 * resolver's reason, making it releasable exactly once.
 */
export function buildResolveDisputeCall(
  caller: string,
  disputeId: number,
  overturn: boolean,
  reason: string,
): TransactionMessage {
  return buildMsgCall(caller, "ResolveDispute", [
    String(disputeId),
    overturn ? "true" : "false",
    reason,
  ]);
}

export interface RealmCallResult {
  hash: string;
  gasUsed?: string;
}

/**
 * Sign + broadcast one realm call through Adena (COMMIT: waits for the
 * block). Returns the tx hash. Throws AdenaRejectedError when the user
 * declines, AdenaError with the realm's own message when the call fails
 * on-chain (e.g. "caller is not the bounty owner").
 */
export async function callRealm(
  message: TransactionMessage,
  memo = "BountyRail",
): Promise<RealmCallResult> {
  const tx = TransactionBuilder.create()
    .messages(message)
    .fee(GAS_FEE_UGNOT, "ugnot")
    .gasWanted(GAS_WANTED)
    .memo(memo)
    .build();
  const res = await getSdk().broadcastTransaction({
    tx,
    broadcastType: BroadcastType.COMMIT,
  });
  if (res.status !== "success" || !res.data?.hash) {
    if (
      res.type === "TRANSACTION_REJECTED" ||
      res.type === "SIGN_REJECTED"
    ) {
      throw new AdenaRejectedError();
    }
    throw new AdenaError(
      describeWalletFailure(
        res.type,
        `Adena could not send the transaction: ${res.message || res.type}`,
      ),
    );
  }
  // COMMIT returns check_tx / deliver_tx: a realm panic surfaces here even
  // when the broadcast itself succeeded.
  const data = res.data as {
    hash: string;
    check_tx?: { ResponseBase?: { Error?: { log?: string } | null; Log?: string } };
    deliver_tx?: {
      ResponseBase?: { Error?: { log?: string } | null; Log?: string };
      GasUsed?: string;
    };
  };
  for (const stage of [data.deliver_tx, data.check_tx]) {
    const err = stage?.ResponseBase?.Error;
    if (err) {
      const log = err.log ?? stage?.ResponseBase?.Log ?? "";
      throw new AdenaError(extractRealmError(log) ?? "realm call failed");
    }
  }
  return { hash: data.hash, gasUsed: data.deliver_tx?.GasUsed };
}
