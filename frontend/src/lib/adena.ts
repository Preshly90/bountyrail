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
import {
  GAS_FEE_UGNOT,
  GAS_WANTED,
  GNO_CHAIN_ID,
  GNO_RPC_URL,
  REALM_PATH,
} from "./config";
import { extractRealmError } from "./gno";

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

let sdk: AdenaSDK | null = null;

export function getSdk(): AdenaSDK {
  if (!sdk) sdk = AdenaSDK.createAdenaWallet();
  return sdk;
}

export interface WalletAccount {
  address: string;
  chainId: string;
}

/**
 * Connect the Adena extension and return the active account.
 *
 * Two SDK quirks shape this (verified in @adena-wallet/sdk 0.1.3 source):
 * - `connectWallet()` swallows a rejected connection — its internal
 *   `connect()` catches the error and only logs it — so a rejection
 *   resolves instead of throwing.
 * - `isConnected()` is NOT a usable check for the Adena provider:
 *   `AdenaWalletProvider.isConnected()` is a stub that always returns
 *   UNSUPPORTED_TYPE/failure, so it can never report success even after
 *   the extension approves the connection. That was the real bug behind
 *   "connected inside Adena but not showing on the site": the approval
 *   succeeded and Adena recorded the site, but our `isConnected()` gate
 *   always failed and we threw AdenaRejectedError anyway.
 * `getAccount()` is the real proof instead: the extension only returns
 * an address when the site is connected. It is retried briefly because
 * on a slow phone the extension can record the approval a beat after
 * `addEstablish` resolves.
 *
 * A third quirk (seen live 2026-12-06): on the user's phone the
 * establish popup's `AddEstablish` promise never resolves — the Connect
 * button spins forever — even though Adena records the site as
 * connected. The SDK's `connectWallet()` always opens that popup, so
 * this function tries `getAccount()` FIRST: when the site is already
 * connected, that returns the address with no popup at all and the
 * hanging establish step is skipped entirely. The popup is only opened
 * when the site is genuinely not connected yet.
 */

/** One getAccount() attempt. Returns the account, or null when the site is not connected (or the wallet is locked). Never opens a popup. */
async function tryGetAccount(s: AdenaSDK): Promise<WalletAccount | null> {
  try {
    const res = await s.getAccount();
    if (res.status === "success" && res.data?.address) {
      return { address: res.data.address, chainId: res.data.chainId };
    }
    return null;
  } catch {
    return null;
  }
}

export async function connectWallet(): Promise<WalletAccount> {
  if (!isAdenaInstalled()) throw new AdenaNotInstalledError();
  const s = getSdk();

  // Fast path: the site is often already connected in Adena — the
  // extension records it even when an earlier popup never resolved on a
  // slow phone. getAccount() proves it with no popup, so try that first.
  const existing = await tryGetAccount(s);
  if (existing) return existing;

  // Not connected yet — open the establish popup via the SDK.
  await s.connectWallet();
  let res: Awaited<ReturnType<typeof s.getAccount>> | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await s.getAccount();
    } catch {
      // getAccount() throws "not connect wallet" when the connection
      // state never reached CONNECTED (rejected / popup dismissed /
      // locked) — a retry cannot fix that, so stop.
      res = null;
      break;
    }
    if (res.status === "success" && res.data?.address) break;
    if (attempt < 2) await new Promise((r) => setTimeout(r, 300));
  }
  if (res?.status !== "success" || !res.data?.address) {
    throw new AdenaRejectedError(
      describeWalletFailure(
        res?.type,
        "Adena did not connect — the request may have been rejected, or the wallet may be locked. Approve the connection in the extension and try again.",
      ),
    );
  }
  return { address: res.data.address, chainId: res.data.chainId };
}

/** Switch the wallet to the configured chain, adding it first if needed. */
export async function ensureNetwork(): Promise<void> {
  const s = getSdk();
  let net;
  try {
    net = await s.getNetwork();
  } catch (err) {
    throw new AdenaError(
      `Adena could not report its network: ${err instanceof Error ? err.message : String(err)} — unlock the wallet and try again.`,
    );
  }
  if (net.status !== "success") {
    throw new AdenaError(
      describeWalletFailure(
        net.type,
        `Adena could not report its network: ${net.message || net.type}`,
      ),
    );
  }
  const current = net.data?.chainId;
  if (current === GNO_CHAIN_ID) return;
  const switched = await s.switchNetwork({ chainId: GNO_CHAIN_ID });
  if (switched.status === "success") return;
  if (switched.type === "UNADDED_NETWORK") {
    const added = await s.addNetwork({
      chainId: GNO_CHAIN_ID,
      chainName:
        GNO_CHAIN_ID === "onyx-1" ? "Gno Onyx Testnet" : "Gno Local Dev",
      rpcUrl: GNO_RPC_URL,
    });
    if (added.status !== "success" && added.type !== "NETWORK_ALREADY_EXISTS") {
      throw new AdenaError(
        describeWalletFailure(
          added.type,
          `Could not add network ${GNO_CHAIN_ID} to Adena: ${added.message || added.type}`,
        ),
      );
    }
    const retry = await s.switchNetwork({ chainId: GNO_CHAIN_ID });
    if (retry.status !== "success") {
      throw new AdenaError(
        describeWalletFailure(
          retry.type,
          `Could not switch Adena to ${GNO_CHAIN_ID}: ${retry.message || retry.type}`,
        ),
      );
    }
    return;
  }
  throw new AdenaError(
    describeWalletFailure(
      switched.type,
      `Adena is on ${current ?? "an unknown network"}; switch it to ${GNO_CHAIN_ID} to use BountyRail.`,
    ),
  );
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
