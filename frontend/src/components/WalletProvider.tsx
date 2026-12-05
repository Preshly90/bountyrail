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

export type WalletStatus = "disconnected" | "connecting" | "connected";

interface WalletContextValue {
  address: string | null;
  chainId: string | null;
  status: WalletStatus;
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
}

const WalletContext = createContext<WalletContextValue | null>(null);

const STORAGE_KEY = "bountyrail-wallet-address";

export function WalletProvider({ children }: { children: ReactNode }) {
  const [address, setAddress] = useState<string | null>(null);
  const [chainId, setChainId] = useState<string | null>(null);
  const [status, setStatus] = useState<WalletStatus>("disconnected");
  const [error, setError] = useState<string | null>(null);

  // Silent restore: if the SDK still holds a session, pick the account back
  // up without popping the extension. Never throws out of the effect.
  useEffect(() => {
    if (!isAdenaInstalled()) return;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (!stored) return;
      getSdk()
        .getAccount()
        .then((res) => {
          if (res.status === "success" && res.data?.address) {
            setAddress(res.data.address);
            setChainId(res.data.chainId);
            setStatus("connected");
          }
        })
        .catch(() => undefined);
    } catch {
      // No wallet session to restore.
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
        setError(err.message);
      } else if (err instanceof AdenaError) {
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Could not connect the wallet.");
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
  const { address, chainId, status, error, connect, disconnect } = useWallet();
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
    <span className="flex flex-col items-end gap-1">
      <button
        onClick={connect}
        disabled={status === "connecting"}
        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-sm font-medium text-emerald-950 hover:bg-emerald-400 disabled:opacity-60"
      >
        {status === "connecting" ? "Connecting…" : "Connect Adena"}
      </button>
      {error && (
        <span className="max-w-64 text-right text-xs text-amber-300">
          {error}{" "}
          <a
            href="https://adena.app/"
            target="_blank"
            rel="noreferrer"
            className="underline"
          >
            Get Adena
          </a>
        </span>
      )}
    </span>
  );
}
