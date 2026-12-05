import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import "./globals.css";
import { WalletConnect, WalletProvider } from "../src/components/WalletProvider";
import { GNO_CHAIN_ID } from "../src/lib/config";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "BountyRail — Proof of Work. Proof of Contribution. Fair Rewards.",
  description:
    "Decentralized contribution marketplace on Gno.land. Funded tasks, verifiable submissions, reviewer approval, transparent escrow, Contribution Passport.",
};

const NAV = [
  { href: "/bounties", label: "Marketplace" },
  { href: "/bounties/new", label: "Create bounty" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/escrow", label: "Escrow" },
  { href: "/activity", label: "Activity" },
];

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <body className="flex min-h-full flex-col bg-zinc-950 text-zinc-100">
        <WalletProvider>
        <header className="border-b border-zinc-800">
          <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4">
            <Link href="/" className="text-xl font-bold tracking-tight">
              Bounty<span className="text-emerald-400">Rail</span>
            </Link>
            <nav className="flex items-center gap-1 sm:gap-2">
              {NAV.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-md px-2 py-1.5 text-sm text-zinc-300 hover:bg-zinc-800 hover:text-white sm:px-3"
                >
                  {item.label}
                </Link>
              ))}
              <span className="ml-2 hidden rounded-full border border-emerald-400/40 bg-emerald-400/10 px-2.5 py-1 text-xs font-medium text-emerald-300 sm:inline">
                {GNO_CHAIN_ID === "onyx-1"
                  ? "Gno.land · Onyx testnet"
                  : `Gno.land · ${GNO_CHAIN_ID}`}
              </span>
              <span className="ml-2">
                <WalletConnect />
              </span>
            </nav>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8">
          {children}
        </main>
        <footer className="border-t border-zinc-800 py-6">
          <div className="mx-auto flex max-w-6xl flex-col gap-1 px-4 text-sm text-zinc-500 sm:flex-row sm:justify-between">
            <span>
              BountyRail — Gnome Tavern Hackathon · Built on Gno.land (Onyx
              testnet)
            </span>
            <span>Contribution Passport · Transparent escrow · No token</span>
          </div>
        </footer>
        </WalletProvider>
      </body>
    </html>
  );
}
