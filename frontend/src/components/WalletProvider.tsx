// Adena wallet state for the whole app. The wallet address is the user's
// identity on BountyRail: bounty owner, reviewer and developer are all
// g1 addresses, and the realm authorizes by the transaction signer.
"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import {
  AdenaError,
  AdenaNotInstalledError,
  connectWallet,
  ensureNetwork,
  getSdk,
  isAdenaInstalled,
} from "../lib/adena";
import { GNO_CHAIN_ID } from "../lib/config";

export type WalletStatus = "disconnected" | "connecting" | "connected";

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
  connect: () => Promise<void>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

const STORAGE_KEY = "bountyrail-wallet-address";

function wrongNetworkMessage(chainId: string): string {
  return `Adena is now on ${chainId} — switch back to ${GNO_CHAIN_ID} in the extension to keep using BountyRail.`;
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [status, setStatus] = useState<WalletStatus>("disconnected");
  const [error, setError] = useState<WalletError | null>(null);

  // Silent restore: if the SDK still holds a session, pick the account back
  // up without popping the extension. Never throws out of the effect. The
  // stored address is only a hint — the live account wins, and a stale
  // stored address is replaced (or cleared when there is no session).
  useEffect(() => {
    if (!isAdenaInstalled()) return;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      getSdk()
        .getAccount()
        .then((res) => {
          if (res.status === "success" && res.data?.address) {
            const addr = res.data.address;
            if (stored && stored !== addr) {
              window.localStorage.setItem(STORAGE_KEY, addr);
            }
            setAddress(addr);
            setChainId(res.data.chainId);
            setStatus("connected");
            if (res.data.chainId !== GNO_CHAIN_ID) {
              setError({
                message: wrongNetworkMessage(res.data.chainId),
                isInstall: false,
              });
            }
          } else {
            window.localStorage.removeItem(STORAGE_KEY);
          }
        })
        .catch(() => undefined);
    } catch {
      // No wallet session to restore.
    }
  }, []);

  // Stay in sync when the user changes account or network inside the
  // extension itself. The SDK (0.1.3) exposes onChangeAccount /
  // onChangeNetwork on the provider; both are registered once for the
  // lifetime of this provider. Verified by code inspection against the
  // SDK types — the first real-browser check must confirm they fire.
  useEffect(() => {
    if (!isAdenaInstalled()) return;
    try {
      const sdk = getSdk();
      sdk.onChangeAccount({
        callback: (addr: string) => {
          if (!addr) {
            window.localStorage.removeItem(STORAGE_KEY);
            setAddress(null);
            setChainId(null);
            setStatus("disconnected");
            setError(null);
            return;
          }
          setAddress(addr);
          setStatus("connected");
          window.localStorage.setItem(STORAGE_KEY, addr);
        },
      });
      sdk.onChangeNetwork({
        callback: (nextChainId: string) => {
          setChainId(nextChainId);
          if (nextChainId !== GNO_CHAIN_ID) {
            setError({
              message: wrongNetworkMessage(nextChainId),
              isInstall: false,
            });
          } else {
            setError((prev) =>
              prev && prev.message.startsWith("Adena is now on ")
                ? null
                : prev,
            );
          }
        },
      });
    } catch {
      // Change events are a convenience; connect + actions still work.
    }
  }, []);

  const connect = useCallback(async () => {
    setError(null);
    setStatus("connecting");
    try {
      const account = await connectWallet();
      await ensureNetwork();
      setAddress(account.address);
      setChainId(account.chainId);
      setStatus("connected");
      window.localStorage.setItem(STORAGE_KEY, account.address);
    } catch (err) {
      setStatus("disconnected");
      if (err instanceof AdenaNotInstalledError) {
        setError({ message: err.message, isInstall: true });
      } else if (err instanceof AdenaError) {
        setError({ message: err.message, isInstall: false });
      } else {
        setError({
          message:
            err instanceof Error ? err.message : "Could not connect the wallet.",
          isInstall: false,
        });
      }
    }
  }, []);

  const disconnect = useCallback(() => {
    try {
      getSdk().disconnectWallet();
    } catch {
      // Already disconnected.
    }
    window.localStorage.removeItem(STORAGE_KEY);
    setAddress(null);
    setChainId(null);
    setStatus("disconnected");
    setError(null);
  }, []);

  const value = useMemo(
    () => ({ address, chainId, status, error, connect, disconnect }),
    [address, chainId, status, error, connect, disconnect],
  );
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

export function WalletConnect() {
  const { address, chainId, status, connect, disconnect } = useWallet();
  if (status === "connected" && address) {
    return (
      <span className="flex items-center gap-2">
        <span
          className="hidden rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-xs font-medium text-emerald-300 sm:inline"
          title={address}
        >
          {shortAddress(address)}
          {chainId ? ` · ${chainId}` : ""}
        </span>
        <button
          onClick={disconnect}
          className="rounded-md px-2 py-1.5 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          Disconnect
        </button>
      </span>
    );
  }
  return (
    <button
      onClick={connect}
      disabled={status === "connecting"}
      className="shrink-0 rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
    >
      {status === "connecting" ? "Connecting…" : "Connect Adena"}
    </button>
  );
}

/**
 * Wallet error as a full-width strip below the header bar (rendered in
 * app/layout.tsx). It used to sit under the Connect button inside the
 * header row, where its 256px width widened the row past the viewport on
 * phones and pushed the whole page sideways. As a banner it wraps
 * naturally at any width and never affects the header row.
 */
export function WalletErrorBanner() {
  const { error } = useWallet();
  if (!error) return null;
  return (
    <div className="border-b border-amber-400/30 bg-amber-400/10 px-4 py-2 text-xs leading-relaxed text-amber-300 sm:text-sm">
      <div className="mx-auto max-w-6xl">
        {error.message}{" "}
        {error.isInstall && (
          <a
            href="https://adena.app/"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Get Adena
          </a>
        )}
      </div>
    </div>
  );
}
