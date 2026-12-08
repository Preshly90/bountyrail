// Shared transaction UX for realm writes (blueprint §4, P1).
//
// One hook owns the whole write lifecycle so every page shows the same
// states and follows the same safety rules:
//
//   idle → preflight → awaiting-approval → broadcast → confirmed
//                                          ↘ failed
//                                          ↘ unknown (pending verification)
//
// - Preflight: the page builds a TxSummary and the user confirms it in
//   the UI BEFORE anything is signed. Nothing is broadcast from a
//   summary the user has not seen.
// - Awaiting approval: the live account is re-verified immediately
//   before the write (`requireLiveAccount` — never a page-load address)
//   and the network is ensured first, so a write can never sign as a
//   stale or switched-away address, or on the wrong chain.
// - Duplicate submissions are impossible while a call is in flight:
//   `begin`/`confirm` are no-ops in a pending phase.
// - A broadcast timeout never blind-resubmits. The hook queries
//   authoritative realm state first (the page's `verifyLanded`, built
//   on `actionLanded`) and surfaces `unknown-pending-verification`
//   with a "check status" retry that re-queries instead of resending.
// - "Confirmed" is only reached after the verifying read succeeds —
//   never from a tx hash alone. For a release that means the
//   settlement record must exist on-chain (`getSettlementOrNull` +
//   `actionLanded`); the hook itself stays generic and the page
//   supplies the check, so the rule cannot be bypassed by a page
//   passing a weaker read.
// - After confirmation the page's `onConfirmed` runs (optimistic
//   update, re-read via the page's `load()`, `notifyChainChanged()`)
//   — the hook never announces a chain change itself, because only
//   the page's confirming read proves the new state.
//
// The state machine lives in `RealmCallController`, a framework-free
// class the hook wraps with `useSyncExternalStore` (the same pattern
// as `chainRefresh.ts`). The controller is what the tests exercise —
// the hook is a thin subscription wrapper over it.
import { useMemo, useState, useSyncExternalStore } from "react";
import type { TransactionMessage } from "@adena-wallet/sdk";
import {
  callRealm as defaultCallRealm,
  ensureNetwork as defaultEnsureNetwork,
  requireLiveAccount as defaultRequireLiveAccount,
  type RealmCallResult,
} from "./adena";
import { REALM_PATH } from "./config";

/** The five transaction states the UI renders distinctly, plus the two
 * resting states around them. `preflight` is the summary awaiting the
 * user's confirmation; `idle` is no transaction in progress. */
export type TxPhase =
  | "idle"
  | "preflight"
  | "awaiting-approval"
  | "broadcast"
  | "confirmed"
  | "failed"
  | "unknown";

/** Phases in which a call is in flight — a second submission is a no-op. */
const PENDING_PHASES: TxPhase[] = ["awaiting-approval", "broadcast"];

/** Phases in which a new transaction may be started. */
const BEGINNABLE_PHASES: TxPhase[] = ["idle", "confirmed", "failed", "unknown"];

/** What the user confirms before signing: the action in plain words,
 * where it goes, what it moves, and what cannot be undone. */
export interface TxSummary {
  /** Plain-language action, e.g. "Fund bounty #3". */
  action: string;
  /** Realm path the call targets. */
  realmPath: string;
  /** Realm function name, e.g. "FundBounty". */
  functionName: string;
  /** Amount moving with the call, in ugnot, or null when the call moves nothing. */
  amountUgnot: number | null;
  /** Denomination of `amountUgnot` — always "ugnot" when an amount is present. */
  denomination: "ugnot" | null;
  /** Who the value goes to, when the call has a recipient (developer,
   * reviewer, or the realm escrow). Null when there is no recipient. */
  recipient: string | null;
  /** What cannot be undone, in plain words. */
  irreversibilityNote: string;
}

export interface BuildTxSummaryInput {
  action: string;
  functionName: string;
  amountUgnot?: number | null;
  recipient?: string | null;
  irreversibilityNote: string;
  realmPath?: string;
}

/** Build a preflight summary. The realm path defaults to the configured
 * realm; amount and recipient are optional and stay null when absent. */
export function buildTxSummary(input: BuildTxSummaryInput): TxSummary {
  return {
    action: input.action,
    realmPath: input.realmPath ?? REALM_PATH,
    functionName: input.functionName,
    amountUgnot: input.amountUgnot ?? null,
    denomination: input.amountUgnot != null ? "ugnot" : null,
    recipient: input.recipient ?? null,
    irreversibilityNote: input.irreversibilityNote,
  };
}

/**
 * The page's half of a write: how to build the message, how to prove
 * it landed, and what to do once it has. `verifyLanded` is the
 * authoritative realm read for this action — it must return true only
 * when the on-chain state proves the action happened (for a release,
 * the settlement record exists). It should poll with `actionLanded`
 * rather than read once: the RPC can lag the block.
 */
export interface RealmCallPlan {
  /** Build the MsgCall for the live signer. May read chain state first
   * (e.g. the create flow reads the block height and bounty count). */
  buildMessage: (
    caller: string,
  ) => TransactionMessage | Promise<TransactionMessage>;
  /** True only when the realm has recorded the action. */
  verifyLanded: () => Promise<boolean>;
  /** Called with the broadcast hash as soon as the wallet returns it. */
  onBroadcast?: (hash: string) => void;
  /** Called after `verifyLanded` succeeds: optimistic update, the
   * page's confirming `load()`, and `notifyChainChanged()` belong here.
   * Only runs once the action is proven on-chain. */
  onConfirmed?: () => Promise<void> | void;
  /** Called when the run ends failed, with the human-readable reason. */
  onFailed?: (error: string) => void;
  /** Called when the run ends unknown, with the human-readable reason. */
  onUnknown?: (error: string) => void;
}

export interface RealmCallDeps {
  requireLiveAccount: () => Promise<{ address: string; chainId: string }>;
  ensureNetwork: () => Promise<void>;
  callRealm: (
    message: TransactionMessage,
    memo?: string,
  ) => Promise<RealmCallResult>;
}

export interface RealmCallState {
  phase: TxPhase;
  /** The summary awaiting confirmation, while phase is "preflight". */
  summary: TxSummary | null;
  /** Broadcast hash, once the wallet has returned one. */
  txHash: string | null;
  /** Human-readable reason for "failed" / "unknown", or null. */
  error: string | null;
  /** True while a call is in flight (awaiting-approval or broadcast). */
  pending: boolean;
  /** True while "check status" is re-querying an unknown transaction. */
  checking: boolean;
}

const INITIAL_STATE: RealmCallState = {
  phase: "idle",
  summary: null,
  txHash: null,
  error: null,
  pending: false,
  checking: false,
};

const UNKNOWN_AFTER_BROADCAST =
  "The transaction was sent but the realm has not recorded the change yet — it may still be confirming. Check status to re-check; this never resends the transaction.";

const UNKNOWN_AFTER_TIMEOUT =
  "The wallet stopped responding while sending the transaction, so its outcome is unknown — it may have landed anyway. Check status to find out; this never resends the transaction.";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * True for errors that mean "we do not know whether the broadcast
 * happened": timeouts and transport failures. A user rejection or a
 * realm refusal is NOT a timeout — those are definite failures (after
 * the landed check below rules out a wallet false-negative).
 */
export function isBroadcastTimeoutError(err: unknown): boolean {
  const msg = errorMessage(err).toLowerCase();
  return (
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("network_timeout") ||
    msg.includes("network") ||
    msg.includes("fetch failed") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up")
  );
}

export class RealmCallController {
  private readonly deps: RealmCallDeps;
  private state: RealmCallState = { ...INITIAL_STATE };
  private listeners = new Set<() => void>();
  private plan: RealmCallPlan | null = null;

  constructor(deps: RealmCallDeps) {
    this.deps = deps;
  }

  getState(): RealmCallState {
    return this.state;
  }

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  };

  private setState(
    patch: Partial<Omit<RealmCallState, "pending">>,
  ): void {
    const next: RealmCallState = { ...this.state, ...patch };
    next.pending = PENDING_PHASES.includes(next.phase);
    this.state = next;
    for (const cb of [...this.listeners]) cb();
  }

  /**
   * Open the preflight summary for a transaction. A no-op while another
   * call is pending, a summary is already awaiting confirmation, or a
   * status check is running — starting a second transaction must never
   * clobber the first.
   * Returns true when the summary was opened.
   */
  begin(summary: TxSummary, plan: RealmCallPlan): boolean {
    if (this.state.checking) return false;
    if (!BEGINNABLE_PHASES.includes(this.state.phase)) return false;
    this.plan = plan;
    this.setState({ phase: "preflight", summary, txHash: null, error: null });
    return true;
  }

  /** The user cancelled before signing: back to idle, nothing sent. */
  cancelPreflight(): boolean {
    if (this.state.phase !== "preflight") return false;
    this.plan = null;
    this.setState({ phase: "idle", summary: null, error: null });
    return true;
  }

  /**
   * Run the confirmed transaction: live-account gate, build, broadcast,
   * then verify against the realm before reporting success. A second
   * call while one is in flight is a no-op (returns false) — the
   * wallet never sees a duplicate submission from a double click.
   */
  async confirm(): Promise<boolean> {
    if (this.state.phase !== "preflight" || !this.plan) return false;
    const plan = this.plan;
    this.setState({ phase: "awaiting-approval", error: null });
    // True once the broadcast was attempted: only then is a landed
    // check meaningful — a failure before broadcast (no live account,
    // wrong network, message build) never touched the chain.
    let broadcastAttempted = false;
    try {
      await this.deps.ensureNetwork();
      const account = await this.deps.requireLiveAccount();
      const message = await plan.buildMessage(account.address);
      broadcastAttempted = true;
      const result = await this.deps.callRealm(message);
      this.setState({ phase: "broadcast", txHash: result.hash });
      plan.onBroadcast?.(result.hash);
      const landed = await this.verifySafely(plan);
      if (landed) {
        await this.finishConfirmed(plan);
      } else {
        this.setState({ phase: "unknown", error: UNKNOWN_AFTER_BROADCAST });
        plan.onUnknown?.(UNKNOWN_AFTER_BROADCAST);
      }
    } catch (err) {
      await this.handleFailure(plan, err, broadcastAttempted);
    }
    return true;
  }

  /**
   * Re-check an unknown transaction against the realm. This re-queries
   * only — it never resends. Returns false unless the state is
   * "unknown" (or a check is already running). The phase stays
   * "unknown" while checking, so no new transaction can start
   * mid-check and clobber it.
   */
  async checkStatus(): Promise<boolean> {
    if (this.state.phase !== "unknown" || !this.plan) return false;
    if (this.state.checking) return false;
    const plan = this.plan;
    this.setState({ checking: true, error: null });
    const landed = await this.verifySafely(plan);
    if (landed) {
      await this.finishConfirmed(plan);
    } else {
      const stillUnknown =
        "Still not recorded on-chain. The transaction may need more time, or it may never have been broadcast — check again shortly. This never resends the transaction.";
      this.setState({ checking: false, phase: "unknown", error: stillUnknown });
      plan.onUnknown?.(stillUnknown);
    }
    return true;
  }

  /** Back to idle: dismiss a terminal state, clear hash and error. */
  reset(): void {
    this.plan = null;
    this.setState({
      phase: "idle",
      summary: null,
      txHash: null,
      error: null,
      checking: false,
    });
  }

  /**
   * Run the page's verifying read. A read failure is not proof the
   * action did not happen — it is "cannot tell", so it resolves to
   * false and the run ends unknown rather than failed or confirmed.
   */
  private async verifySafely(plan: RealmCallPlan): Promise<boolean> {
    try {
      return await plan.verifyLanded();
    } catch {
      return false;
    }
  }

  /** The verifying read proved the action landed: run the page's
   * post-confirmation work, then report confirmed. */
  private async finishConfirmed(plan: RealmCallPlan): Promise<void> {
    try {
      await plan.onConfirmed?.();
    } catch (err) {
      // The action landed — the failure is in the page's follow-up
      // (e.g. the confirming re-read), not the transaction. Report
      // confirmed and keep the reason visible rather than failing a
      // transaction that is already on-chain.
      this.setState({ phase: "confirmed", checking: false, error: errorMessage(err) });
      return;
    }
    this.setState({ phase: "confirmed", checking: false, error: null });
  }

  /**
   * A failure anywhere in the run. When a broadcast was attempted the
   * wallet may have reported a failure for a transaction that actually
   * landed (seen live 2026-12-06) — verify against the chain first.
   * A landed action is a success, not a failure. An unlanded timeout
   * is unknown, never a blind resubmit; anything else is failed.
   */
  private async handleFailure(
    plan: RealmCallPlan,
    err: unknown,
    broadcastAttempted: boolean,
  ): Promise<void> {
    if (broadcastAttempted) {
      const landed = await this.verifySafely(plan);
      if (landed) {
        await this.finishConfirmed(plan);
        return;
      }
      if (isBroadcastTimeoutError(err)) {
        this.setState({ phase: "unknown", error: UNKNOWN_AFTER_TIMEOUT });
        plan.onUnknown?.(UNKNOWN_AFTER_TIMEOUT);
        return;
      }
    }
    const message = errorMessage(err);
    this.setState({ phase: "failed", error: message });
    plan.onFailed?.(message);
  }
}

/** Create a controller with the production Adena deps. */
export function createRealmCallController(
  deps: Partial<RealmCallDeps> = {},
): RealmCallController {
  return new RealmCallController({
    requireLiveAccount: deps.requireLiveAccount ?? defaultRequireLiveAccount,
    ensureNetwork: deps.ensureNetwork ?? defaultEnsureNetwork,
    callRealm: deps.callRealm ?? defaultCallRealm,
  });
}

export interface UseRealmCallHandle {
  state: RealmCallState;
  begin: (summary: TxSummary, plan: RealmCallPlan) => boolean;
  confirm: () => Promise<boolean>;
  cancelPreflight: () => boolean;
  checkStatus: () => Promise<boolean>;
  reset: () => void;
}

/**
 * React hook over `RealmCallController`: the shared transaction UX for
 * one write flow on a page. Pages with two independent write surfaces
 * (e.g. the bounty detail page's owner actions and submission form)
 * use one instance per surface. Accepts the same dep overrides as
 * `createRealmCallController` for tests.
 */
export function useRealmCall(deps: Partial<RealmCallDeps> = {}): UseRealmCallHandle {
  // Lazy init: one controller per hook instance for its lifetime.
  // (Deps are construction-time only — pages pass none; tests construct
  // the controller directly.)
  const [controller] = useState(() => createRealmCallController(deps));
  const state = useSyncExternalStore(
    controller.subscribe,
    () => controller.getState(),
    () => controller.getState(),
  );
  return useMemo<UseRealmCallHandle>(
    () => ({
      state,
      begin: (summary, plan) => controller.begin(summary, plan),
      confirm: () => controller.confirm(),
      cancelPreflight: () => controller.cancelPreflight(),
      checkStatus: () => controller.checkStatus(),
      reset: () => controller.reset(),
    }),
    [controller, state],
  );
}
