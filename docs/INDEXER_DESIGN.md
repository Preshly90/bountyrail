# Production indexer — design (Phase 8 follow-up, not built)

Status: **design only**. The live app reads the realm directly
(`GET /api/activity` aggregates realm reads with a 15 s per-instance
cache; the realm stays the only authority). This document records what
a production indexer would look like, so the work is scoped and honest
rather than hand-waved — and why it was not built in this phase.

## Why an indexer at all

Direct realm reads are correct and sufficient at hackathon scale, but
they have three limits:

1. **Read amplification.** `listBounties` is now 1 + ceil(N/100) RPC
   calls (Phase 8 `ListBounties` helper); submissions, settlements and
   disputes are still 1 + 2N each. A marketplace with thousands of
   bounties would paginate slowly and hammer the public RPC.
2. **No search.** There is no full-text search over titles,
   descriptions or skills, and no filtering by anything except what the
   client can compute after fetching everything.
3. **No transition history beyond the record.** Phase 8 records
   FundedAt / OpenedAt / ClosedAt on the Bounty itself, so the feed no
   longer needs an indexer for heights — but a watcher would still be
   the only way to reconstruct *when* a bounty moved between states
   that leave no height (none remain on the Bounty record today; the
   gap is closed for the MVP).

## Design

- **Watcher:** a Node.js process (same repo, `indexer/`) that polls
  the Onyx RPC for new blocks (or subscribes to the tx-indexer
  GraphQL endpoint) and, for every transaction touching the realm
  path, re-reads the affected records via `abci_query` and upserts
  them into PostgreSQL.
- **Schema:** one table per realm record (`bounties`, `submissions`,
  `settlements`, `disputes`, `profiles`) mirroring the realm structs
  1:1, plus a `transitions` table (bounty_id, from_status, to_status,
  height, tx_hash) written by the watcher so state changes are
  auditable even if a record is later overwritten. The realm stays
  authoritative: the indexer never writes to the chain, and any
  mismatch between the indexer and a fresh realm read is a bug in the
  indexer, surfaced by the existing integrity check on the Passport
  page (profile totals vs the settlement list).
- **Reads:** `GET /api/activity` and the marketplace list switch to
  the database with `?limit=`/`?offset=` pagination and `?q=` search;
  every response carries the `height` it was read at, and the UI keeps
  a "verify on-chain" link (gnoweb / RPC tx lookup) per record.
- **Hosting:** the watcher needs a durably running process and a
  hosted Postgres (e.g. Supabase, Neon, or a small VPS). It cannot
  run durably from this sandbox, which is why it is a follow-up, not
  a Phase 8 build.

## What is NOT needed for the hackathon submission

The submission's demo runs against the realm directly; the judges can
reproduce every workflow from the repo + gnodev + (Phase 9) the Onyx
deployment. The indexer is a scale feature, not a correctness one.

## IPFS pinning — the other named follow-up

Evidence upload to IPFS needs a pinning-service key (e.g. Pinata,
web3.storage, or a self-hosted Kubo node). No such key exists from
this sandbox, so no upload is faked: the submit form computes a
SHA-256 of a file in the browser and records `sha256:<hex>` on-chain,
and the file itself is not uploaded anywhere (the form says so). A
pinning integration would: upload the file, record the returned CID
as the evidence hash, and let anyone fetch the file from a public
gateway to verify the hash matches. Until then, the hash proves
integrity of a file the submitter keeps — not its quality (blueprint
§9), and the UI says exactly that.
