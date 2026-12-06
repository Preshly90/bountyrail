/**
 * Global on-chain refresh signal.
 *
 * Problem it solves: after a wallet-approved transaction (create, fund,
 * open, submit, approve, release, …) the site used to show the old state
 * until the user refreshed the page manually. Each page fetched its data
 * once on mount and never again, and `pollUntil` silently returned stale
 * data when the RPC lagged, so even the pages that polled could display
 * the pre-transaction state as "confirmed".
 *
 * How it works: a single module-level counter. Any code that changes
 * on-chain state calls `notifyChainChanged()` once the realm has recorded
 * the change (i.e. after the confirming poll succeeds). Every data-loading
 * page subscribes with `useChainRefresh()` and re-runs its load when the
 * counter moves, so the whole app updates immediately — no manual refresh.
 *
 * The counter lives outside React state on purpose: the signal must reach
 * pages that are already mounted (marketplace, dashboard, escrow, …) as
 * well as the page that performed the action, and it must survive client
 * navigation. `useSyncExternalStore` is the React-idiomatic subscription
 * for an external store like this.
 */
import { useSyncExternalStore } from "react";

let token = 0;
const listeners = new Set<() => void>();

/**
 * Subscribe to refresh announcements. Returns an unsubscribe function.
 * Used by `useChainRefresh`; exported so non-React code (and unit tests)
 * can listen too.
 */
export function subscribeChainRefresh(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Current refresh token (also what `useChainRefresh` returns). */
export function getChainRefreshToken(): number {
  return token;
}

/**
 * Announce that on-chain state changed. Call this once a realm call has
 * been confirmed (the confirming poll saw the new state), never right
 * after broadcast — the RPC can lag the block, and notifying early would
 * make other pages refetch stale data.
 */
export function notifyChainChanged(): void {
  token += 1;
  for (const cb of [...listeners]) cb();
}

/**
 * React hook: the current refresh token. Add it to a data-loading
 * `useEffect` dependency array and the page refetches whenever any
 * on-chain change is announced.
 */
export function useChainRefresh(): number {
  return useSyncExternalStore(subscribeChainRefresh, getChainRefreshToken, getChainRefreshToken);
}
