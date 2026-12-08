// Adena wallet state for the whole app — the wave-1 9-state model
// (blueprint §3 / §7): unavailable / disconnected / connecting /
// connected / wrong-network / locked / rejected / timed-out / error.
//
// The wallet address is the user's identity on BountyRail: bounty
// owner, reviewer and developer are all g1 addresses, and the realm
// authorizes by the transaction signer.
//
// All session logic lives in the controller (./walletSession, reached
// via getWalletSession() in ./adena); this provider only mirrors its
// state into React and renders one distinct UI per state. The stored
// address from the old 3-state provider is never trusted — every
// address shown here was read live from the extension.
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { getWalletSession, isAdenaInstalled, waitForAdenaInstalled } from "../lib/adena";
import { GNO_CHAIN_ID } from "../lib/config";
import {
  DISCONNECT_NOTE,
  describeWalletState,
  type WalletSessionState,
  type WalletSessionStatus,
} from "../lib/walletSession";

export type WalletStatus = WalletSessionStatus;

export interface WalletError {
  message: string;
  /** True only when the fix is installing the extension. */
  isInstall: boolean;
}

interface WalletContextValue {
  address: string | null;
  chainId: string | null;
  status: WalletStatus;
  error: WalletError | null;
  /** True only in "connected" — the only state that may sign. */
  canSign: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
  /** User-triggered switch to the expected chain (wrong-network recovery). */
  switchNetwork: () => Promise<void>;
  /** No-popup re-check (timed-out / locked recovery): re-reads the live
   * account + network only, never opens another popup. */
  retryConnectionCheck: () => Promise<void>;
}

const WalletContext = createContext<WalletContextValue | null>(null);

const STORAGE_KEY = "bountyrail-wallet-address";

const INITIAL_SESSION: WalletSessionState = {
  status: "disconnected",
  address: null,
  chainId: null,
  error: null,
  canSign: false,
  lastVerifiedAt: null,
};

/** Grace window for late provider injection (Mises injects `window.adena`
 * asynchronously after load — see waitForAdenaInstalled). Only after this
 * window elapses with no provider do we conclude "not installed". */
const DETECTION_TIMEOUT_MS = 10_000;
const DETECTION_INTERVAL_MS = 250;

export function WalletProvider({ children }: { children: ReactNode }) {
  /**
   * `null` = still watching for the provider (do NOT show "Get Adena"
   * yet); `true` = detected; `false` = grace window elapsed, absent.
   * The pre-upgrade bug was deciding this once at mount: on Mises the
   * provider is injected after React mounts, so the mount-time read
   * returned false and the app showed "Get Adena" forever on a phone
   * that had Adena installed.
   */
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [session, setSession] = useState<WalletSessionState>(INITIAL_SESSION);
  const restored = useRef(false);
  const wired = useRef(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  /**
   * Wire the session controller into React (subscribe, change listeners,
   * focus reconciliation, one silent restore). Runs once, the first
   * time the provider is detected — at mount, on a later poll tick, on
   * a focus return, or at connect-tap time.
   */
  const wireUp = useCallback(() => {
    if (wired.current) return;
    wired.current = true;
    const controller = getWalletSession();
    unsubscribeRef.current = controller.subscribe((next) =>
      setSession({ ...next }),
    );
    setSession({ ...controller.getState() });
    controller.attachChangeListeners();
    controller.startFocusReconciliation();
    // Silent restore, once: pick a live session back up without
    // popping the extension. A wrong-chain session restores as
    // "wrong-network"; a missing one as "disconnected".
    if (!restored.current) {
      restored.current = true;
      controller.restore().catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const abort = new AbortController();

    // Re-check right now (used by the poll path, focus and visibility
    // returns, and the mount check): if the provider has appeared,
    // record it and wire the controller up.
    const checkNow = () => {
      if (cancelled) return;
      if (isAdenaInstalled()) {
        setInstalled(true);
        wireUp();
        abort.abort();
      }
    };

    // Immediate check first — Mises usually injects before mount, and
    // the late-injection path below only matters when it has not yet.
    checkNow();
    if (isAdenaInstalled()) {
      return () => {
        cancelled = true;
        abort.abort();
        if (wired.current) {
          unsubscribeRef.current?.();
          getWalletSession().stopFocusReconciliation();
        }
      };
    }

    // Not present yet — keep watching for the grace window: poll, and
    // re-check immediately on focus / visibility return (the provider
    // can appear while the tab is in the background). The focus and
    // visibility listeners stay for the provider's lifetime, so a
    // provider that appears even after the grace window (e.g. the user
    // unlocks the wallet in another tab and returns) is still picked
    // up instead of leaving "Get Adena" stuck on screen.
    window.addEventListener("focus", checkNow);
    const onVisibility = () => {
      if (document.visibilityState === "visible") checkNow();
    };
    document.addEventListener("visibilitychange", onVisibility);
    void waitForAdenaInstalled(
      DETECTION_TIMEOUT_MS,
      DETECTION_INTERVAL_MS,
      abort.signal,
    ).then((found) => {
      if (cancelled) return;
      if (found) {
        setInstalled(true);
        wireUp();
      } else {
        // Grace window elapsed with no provider: conclude absent.
        setInstalled(false);
      }
    });

    return () => {
      cancelled = true;
      abort.abort();
      window.removeEventListener("focus", checkNow);
      document.removeEventListener("visibilitychange", onVisibility);
      if (wired.current) {
        unsubscribeRef.current?.();
        getWalletSession().stopFocusReconciliation();
      }
    };
  }, [wireUp]);

  const status: WalletStatus =
    installed === false ? "unavailable" : session.status;

  const connect = useCallback(async () => {
    // Live re-check at tap time (never the mount-time verdict): the
    // provider may have appeared after the grace window, and the
    // button must work then. Wire the controller first if detection
    // only just happened, so the session state mirrors the connect.
    if (!isAdenaInstalled()) return;
    wireUp();
    await getWalletSession().connect().catch(() => undefined);
  }, [wireUp]);

  const disconnect = useCallback(() => {
    getWalletSession().disconnect();
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      // Storage unavailable — the session is already cleared.
    }
  }, []);

  const switchNetwork = useCallback(async () => {
    await getWalletSession().switchNetwork().catch(() => undefined);
  }, []);

  const retryConnectionCheck = useCallback(async () => {
    await getWalletSession().retryConnectionCheck().catch(() => undefined);
  }, []);

  const value = useMemo(() => {
    const error: WalletError | null =
      status === "unavailable"
        ? {
            message:
              "Adena wallet is not installed in this browser. Install the extension from https://adena.app/ and create or import a wallet first.",
            isInstall: true,
          }
        : session.error
          ? { message: session.error, isInstall: false }
          : null;
    return {
      address: session.address,
      chainId: session.chainId,
      status,
      error,
      canSign: session.canSign,
      connect,
      disconnect,
      switchNetwork,
      retryConnectionCheck,
    };
  }, [
    session.address,
    session.chainId,
    session.canSign,
    session.error,
    status,
    connect,
    disconnect,
    switchNetwork,
    retryConnectionCheck,
  ]);
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error("useWallet must be used inside <WalletProvider>");
  return ctx;
}

export function shortAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/**
 * Copy-address button: copies the full address to the clipboard and
 * confirms briefly. Clipboard failures are silent — the full address
 * is always available as the button's title.
 */
function CopyAddressButton({ address }: { address: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        if (typeof navigator === "undefined" || !navigator.clipboard) return;
        navigator.clipboard
          .writeText(address)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 2000);
          })
          .catch(() => undefined);
      }}
      title={copied ? "Copied!" : `Copy full address: ${address}`}
      aria-label={copied ? "Address copied" : `Copy full address ${address}`}
      className="min-h-11 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white sm:min-h-0"
    >
      {copied ? "Copied ✓" : "Copy"}
    </button>
  );
}

const CONNECT_BUTTON =
  "shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60";

/** Header wallet control: one distinct UI per session state. */
export function WalletConnect() {
  const {
    address,
    chainId,
    status,
    connect,
    disconnect,
    switchNetwork,
    retryConnectionCheck,
  } = useWallet();

  if (status === "connected" && address) {
    return (
      <span className="flex items-center gap-1">
        <span
          className="hidden rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-xs font-medium text-emerald-300 sm:inline"
          title={address}
        >
          {shortAddress(address)}
          {chainId ? ` · ${chainId}` : ""}
        </span>
        <CopyAddressButton address={address} />
        <button
          onClick={disconnect}
          title={DISCONNECT_NOTE}
          aria-label={`Disconnect wallet. ${DISCONNECT_NOTE}`}
          className="min-h-11 rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white sm:min-h-0"
        >
          Disconnect
        </button>
      </span>
    );
  }

  if (status === "unavailable") {
    return (
      <a
        href="https://adena.app/"
        target="_blank"
        rel="noreferrer"
        className={CONNECT_BUTTON}
      >
        Get Adena
      </a>
    );
  }

  if (status === "wrong-network") {
    return (
      <span className="flex items-center gap-2">
        <span className="hidden rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-xs font-medium text-amber-300 sm:inline">
          ⚠ Wrong network{chainId ? ` · ${chainId}` : ""}
        </span>
        <button onClick={switchNetwork} className={CONNECT_BUTTON}>
          Switch to {GNO_CHAIN_ID}
        </button>
      </span>
    );
  }

  if (status === "timed-out") {
    return (
      <button onClick={retryConnectionCheck} className={CONNECT_BUTTON}>
        Check connection again
      </button>
    );
  }

  if (status === "locked") {
    return (
      <span className="flex items-center gap-2">
        <span className="hidden text-xs text-amber-300 sm:inline">
          🔒 Adena is locked
        </span>
        <button onClick={retryConnectionCheck} className={CONNECT_BUTTON}>
          Check again
        </button>
      </span>
    );
  }

  if (status === "connecting") {
    return (
      <button disabled className={CONNECT_BUTTON}>
        Connecting…
      </button>
    );
  }

  // disconnected, rejected, error — all recover with a fresh connect.
  return (
    <button onClick={connect} className={CONNECT_BUTTON}>
      {status === "rejected" || status === "error"
        ? "Try connecting again"
        : "Connect Adena"}
    </button>
  );
}

/**
 * Wallet status as a full-width strip below the header bar (rendered in
 * app/layout.tsx). It used to sit under the Connect button inside the
 * header row, where its 256px width widened the row past the viewport on
 * phones and pushed the whole page sideways. As a banner it wraps
 * naturally at any width and never affects the header row.
 *
 * Only states that need the user to act get a banner — disconnected and
 * connecting are already clear from the header button, and connected
 * needs nothing. Each banner carries that state's own title, body and
 * recovery action (switch / no-popup recheck / retry), never a generic
 * "something went wrong".
 */
export function WalletErrorBanner() {
  const {
    address,
    chainId,
    status,
    error,
    canSign,
    connect,
    switchNetwork,
    retryConnectionCheck,
  } = useWallet();

  const bannerStates: WalletStatus[] = [
    "unavailable",
    "wrong-network",
    "locked",
    "rejected",
    "timed-out",
    "error",
  ];
  if (!bannerStates.includes(status)) return null;

  const copy = describeWalletState(
    {
      status,
      address,
      chainId,
      error: error?.message ?? null,
      canSign,
      lastVerifiedAt: null,
    },
    GNO_CHAIN_ID,
  );

  const onAction = () => {
    if (status === "wrong-network") void switchNetwork();
    else if (status === "timed-out" || status === "locked")
      void retryConnectionCheck();
    else if (status !== "unavailable") void connect();
  };

  const tone =
    status === "wrong-network" || status === "locked" || status === "timed-out"
      ? "border-amber-400/30 bg-amber-400/10 text-amber-300"
      : status === "unavailable"
        ? "border-zinc-700 bg-zinc-900 text-zinc-300"
        : "border-red-400/30 bg-red-400/10 text-red-200";

  return (
    <div className={`border-b px-4 py-2 text-xs leading-relaxed sm:text-sm ${tone}`}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-3 gap-y-1">
        <span>
          <strong>{copy.title}:</strong> {copy.body}
        </span>
        {status === "unavailable" ? (
          <a
            href="https://adena.app/"
            target="_blank"
            rel="noreferrer"
            className="font-medium underline"
          >
            Get Adena
          </a>
        ) : (
          copy.actionLabel && (
            <button
              type="button"
              onClick={onAction}
              className="min-h-11 font-medium underline sm:min-h-0"
            >
              {copy.actionLabel}
            </button>
          )
        )}
      </div>
    </div>
  );
}
