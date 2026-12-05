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

// Local development realm path. The Onyx deployment will use the deployer's
// address namespace: gno.land/r/<g1-address>/bountyrail — set
// NEXT_PUBLIC_REALM_PATH to that value once the realm is deployed.
export const REALM_PATH =
  process.env.NEXT_PUBLIC_REALM_PATH ?? "gno.land/r/bountyrail/bountyrail";

// Gno.land's smallest unit: 1 GNOT = 1_000_000 ugnot.
export const UGNOT_PER_GNOT = 1_000_000;

// Gas for realm calls, verified against local gnodev (v1.8.1):
// CreateBounty used 2,904,089 gas, UpdateBounty 3,248,801, CloseBounty
// 3,038,411. Gas wanted 5,000,000 leaves headroom; the chain minimum gas
// price is 1 ugnot per 1000 gas, so the fee must be >= gasWanted / 1000.
export const GAS_WANTED = 5_000_000;
export const GAS_FEE_UGNOT = 5_000;

// gnoweb (realm browser) and the tx indexer. GnoScan is NOT cited anywhere:
// gnoscan.com is a parked domain and no official explorer URL is published.
export const GNOWEB_URL =
  process.env.NEXT_PUBLIC_GNOWEB_URL ?? "https://latest.testnets.gno.land";
export const TX_INDEXER_URL =
  process.env.NEXT_PUBLIC_TX_INDEXER_URL ??
  "https://indexer.onyx.testnets.gno.land/graphql";

/** Public gnoweb URL for the realm, e.g. https://latest.testnets.gno.land/r/bountyrail/bountyrail */
export function realmWebUrl(realmPath: string = REALM_PATH): string {
  const withoutPrefix = realmPath.replace(/^gno\.land\//, "");
  return `${GNOWEB_URL.replace(/\/$/, "")}/${withoutPrefix}`;
}
