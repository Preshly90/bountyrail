// BountyRail chain configuration.
//
// All values come from public env vars so the same build can point at the
// local gnodev chain (development) or the Onyx testnet (production demo).
// Nothing here is secret: realm paths, RPC URLs and chain IDs are public.
export const GNO_RPC_URL =
  process.env.NEXT_PUBLIC_GNO_RPC_URL ??
  "https://rpc.onyx.testnets.gno.land:443";

export const GNO_CHAIN_ID =
  process.env.NEXT_PUBLIC_GNO_CHAIN_ID ?? "onyx-1";

// Production realm path. Redeployed 2026-12-05 ~23:59 WAT as
// `bountyrailv2` (tx 2nbz96bDZ5PXazwb9flr0hz9dPg+ek2QWLIp4MR4BHs=,
// height 1,652,964) with the post-deploy review fixes — the original
// `bountyrail` realm is immutable, and the Gno package name must match
// the path's last element, so the fixed realm lives at a new path.
// Local development can override it with NEXT_PUBLIC_REALM_PATH.
export const REALM_PATH =
  process.env.NEXT_PUBLIC_REALM_PATH ??
  "gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2";

// Gno.land's smallest unit: 1 GNOT = 1_000_000 ugnot.
export const UGNOT_PER_GNOT = 1_000_000;

// Gas for realm calls, measured against local gnodev (v1.8.1, Phase 2 +
// Phase 3 probes): create 3,519,269, update 3,248,801, close 3,038,411,
// fund 4,139,216, open 3,470,887, submit 4,287,465, approve 4,047,420,
// refund 4,142,270, release 5,183,156. The release is the most expensive
// call (banker send + settlement record) and EXCEEDS the old 5,000,000
// cap — a release broadcast at 5M fails with "out of gas" (proven live
// 2026-12-05). Gas wanted 8,000,000 covers every call with headroom; the
// chain minimum gas price is 1 ugnot per 1000 gas, so the fee must be >=
// gasWanted / 1000. Only gas actually used is charged; wanted is a cap.
// Phase 8 finding (measured live 2026-12-05): CreateBounty gas grows
// ~164,000 per existing bounty (the realm appends to the `bounties`
// slice, and the VM charges for the growing backing store) — a create
// at N=25 bounties already uses 7,947,072 gas, and at N=26 it exceeds
// the old 8,000,000 cap and fails (proven: a 20M-wanted create at N=26
// committed at 8,110,669 gas). The cap is therefore raised to
// 20,000,000, which covers creates to roughly N=100 at the measured
// slope; fund/submit/release do not append to `bounties` and grow far
// more slowly (the Phase 8 probe measures fund/submit at N=1 vs N=53).
// This is a cap raise, not a fix for the linear growth: a future
// refactor to a map-keyed store (or sharded bounty lists) is the real
// answer past a few hundred bounties, and the Onyx block gas limit for
// a 20M-wanted tx still needs confirming on testnet (Phase 9).
export const GAS_WANTED = 20_000_000;
export const GAS_FEE_UGNOT = 20_000;

// gnoweb (realm browser). GnoScan is NOT cited anywhere: gnoscan.com is
// a parked domain and no official explorer URL is published. Tx lookups
// go through the public RPC (see txRpcUrl below), not the indexer
// GraphQL root — the indexer has no per-tx page to link to.
export const GNOWEB_URL =
  process.env.NEXT_PUBLIC_GNOWEB_URL ?? "https://latest.testnets.gno.land";

/** Public gnoweb URL for the realm, e.g. https://latest.testnets.gno.land/r/bountyrail/bountyrail */
export function realmWebUrl(realmPath: string = REALM_PATH): string {
  const withoutPrefix = realmPath.replace(/^gno\.land\//, "");
  return `${GNOWEB_URL.replace(/\/$/, "")}/${withoutPrefix}`;
}

/**
 * Per-transaction lookup on the public RPC: GET /tx?hash=0x<HEX> returns
 * the tx's height, result and raw bytes as JSON. Verified live against
 * local gnodev (Phase 7) and documented at docs.gno.land (the URI
 * transport accepts a 0x-prefixed hex hash). This is the link the tx
 * boxes use — the tx-indexer GraphQL root is not a per-tx surface, and
 * no gnoweb /tx/<hash> page route is published, so neither is cited.
 * The broadcast hash the Adena SDK returns is uppercase hex.
 */
export function txRpcUrl(hash: string): string {
  const hex = hash.startsWith("0x") ? hash.slice(2) : hash;
  return `${GNO_RPC_URL.replace(/\/$/, "")}/tx?hash=0x${hex}`;
}
