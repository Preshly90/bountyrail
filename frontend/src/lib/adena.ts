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
  constructor() {
    super("Transaction rejected in the Adena wallet.");
    this.name = "AdenaRejectedError";
  }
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

/** Connect the Adena extension and return the active account. */
export async function connectWallet(): Promise<WalletAccount> {
  if (!isAdenaInstalled()) throw new AdenaNotInstalledError();
  const s = getSdk();
  await s.connectWallet();
  const res = await s.getAccount();
  if (res.status !== "success" || !res.data?.address) {
    throw new AdenaError(
      `Adena could not return an account: ${res.message || res.type}`,
    );
  }
  return { address: res.data.address, chainId: res.data.chainId };
}

/** Switch the wallet to the configured chain, adding it first if needed. */
export async function ensureNetwork(): Promise<void> {
  const s = getSdk();
  const net = await s.getNetwork();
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
    if (added.status !== "success") {
      throw new AdenaError(
        `Could not add network ${GNO_CHAIN_ID} to Adena: ${added.message || added.type}`,
      );
    }
    const retry = await s.switchNetwork({ chainId: GNO_CHAIN_ID });
    if (retry.status !== "success") {
      throw new AdenaError(
        `Could not switch Adena to ${GNO_CHAIN_ID}: ${retry.message || retry.type}`,
      );
    }
    return;
  }
  throw new AdenaError(
    `Adena is on ${current ?? "an unknown network"}; switch it to ${GNO_CHAIN_ID} to use BountyRail.`,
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
): TransactionMessage {
  return buildMsgCall(
    caller,
    "FundBounty",
    [String(id)],
    REALM_PATH,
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
    if (res.type === "TRANSACTION_REJECTED") throw new AdenaRejectedError();
    throw new AdenaError(
      `Adena could not send the transaction: ${res.message || res.type}`,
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
