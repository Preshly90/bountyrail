// Mobile navigation: a hamburger button (visible below the md breakpoint)
// that opens a dropdown panel with the same links as the desktop nav.
// The desktop nav lives in app/layout.tsx and is hidden on small screens,
// so the header row stays compact and the page never overflows the viewport.
"use client";

import Link from "next/link";
import { useState } from "react";
import { GNO_CHAIN_ID } from "../lib/config";

const NAV = [
  { href: "/bounties", label: "Marketplace" },
  { href: "/bounties/new", label: "Create bounty" },
  { href: "/dashboard", label: "Dashboard" },
  { href: "/escrow", label: "Escrow" },
  { href: "/activity", label: "Activity" },
];

export function MobileNav() {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative md:hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        className="flex h-9 w-9 items-center justify-center rounded-lg border border-zinc-700 text-zinc-200 hover:bg-zinc-800"
      >
        {open ? (
          <span aria-hidden="true" className="text-lg leading-none">
            ✕
          </span>
        ) : (
          <span aria-hidden="true" className="flex flex-col gap-1">
            <span className="block h-0.5 w-5 bg-current" />
            <span className="block h-0.5 w-5 bg-current" />
            <span className="block h-0.5 w-5 bg-current" />
          </span>
        )}
      </button>
      {open && (
        <>
          <button
            type="button"
            aria-label="Close menu"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 cursor-default"
          />
          <div className="absolute right-0 top-full z-50 mt-2 w-56 rounded-xl border border-zinc-800 bg-zinc-900 p-2 shadow-xl">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setOpen(false)}
                className="block rounded-lg px-3 py-2 text-sm text-zinc-200 hover:bg-zinc-800 hover:text-white"
              >
                {item.label}
              </Link>
            ))}
            <div className="mt-1 border-t border-zinc-800 px-3 py-2 text-xs font-medium text-emerald-300">
              {GNO_CHAIN_ID === "onyx-1"
                ? "Gno.land · Onyx testnet"
                : `Gno.land · ${GNO_CHAIN_ID}`}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
