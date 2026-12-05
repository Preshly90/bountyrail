# BountyRail

**Proof of Work. Proof of Contribution. Fair Rewards.**

Decentralized contribution marketplace on [Gno.land](https://gno.land/) — projects publish funded tasks, developers submit verifiable work, reviewers approve it, and rewards are released transparently. Every completed contribution builds a portable, verifiable record: the **Contribution Passport**.

Built for the **Gnome Tavern Hackathon** (DoraHacks). Solo entry by London Precious ([@preshly90](https://github.com/Preshly90)).

> **Status: Phase 1 — Foundation (2026-12-05).** The Next.js shell runs and the Gno realm compiles and tests locally. The frontend is **not yet connected** to the realm, no wallet is connected, and nothing has been deployed to testnet. No mocked chain data is presented as real — pages that will show on-chain state say so explicitly.

## Architecture

| Layer | Implementation |
|---|---|
| Frontend | Next.js 16 (App Router) + TypeScript + Tailwind v4 — `frontend/` |
| Wallet | Adena (Phase 7) — [adena.app](https://adena.app/) |
| On-chain logic | Gno realm — `gno/r/bountyrail/` |
| Network | Gno.land **Onyx testnet** (chain ID `onyx-1`) |
| Evidence storage | IPFS / content-addressed store (hash on-chain) — Phase 4 |
| Hosting | Vercel (planned) |

The realm is the authoritative source of truth for bounty state, authorization, escrow rules, approval and reputation records. The frontend makes it usable; any indexer is a read convenience only.

## Verified network facts (checked 2026-12-05)

| Fact | Value | Evidence |
|---|---|---|
| Testnet | Onyx / Test17, launched 2026-09-28 | [docs.gno.land/resources/gnoland-networks](https://docs.gno.land/resources/gnoland-networks/) |
| Chain ID | `onyx-1` | Same page + live RPC `/status` returned `network: "onyx-1"` |
| RPC | `https://rpc.onyx.testnets.gno.land:443` (also `https://rpc.latest.testnets.gno.land:443`, always the current testnet) | Same page; live `/status` answered, height 1,632,281, `catching_up: false` |
| Tx indexer | `https://indexer.onyx.testnets.gno.land/graphql` | Same page |
| Faucet | `https://faucet.gno.land/` — Onyx Faucet listed Available for `onyx-1`; paste a `g1…` address, pick the testnet, rate-limited per address | Faucet Hub page + [getting started](https://docs.gno.land/builders/getting-started/) |
| Wallet | Adena — "the only wallet you need, tailored for gno.land"; browser extension live, mobile coming soon | [adena.app](https://adena.app/) |
| Realm browser | `https://latest.testnets.gno.land/` (gnoweb) | Getting-started docs |
| Mainnet | `gnoland-1`, launched 2026-09-12, no faucet | Networks page |
| Explorer | **GnoScan URL not verified from official sources** — `gnoscan.com` is a parked domain as of this check, and the official networks page lists no explorer. Use gnoweb (`latest.testnets.gno.land`) and the tx-indexer until a live GnoScan URL is confirmed. | Direct check 2026-12-05 |
| Toolchain | gno / gnokey / gnodev **v1.8.1** (installed from the v1.8.1 release; checksums verified) | `gno version` on this machine |

## The realm

`gno/r/bountyrail/` — module `gno.land/r/bountyrail/bountyrail` (local dev path; the testnet deploy will use the deployer's address namespace, `gno.land/r/<g1-address>/bountyrail`).

Operations (blueprint §7): `CreateBounty`, `UpdateBounty`, `CloseBounty`, `SubmitContribution`, `ApproveContribution`, `RejectContribution`, `GetBounty`, `GetDeveloperProfile` (+ `GetSubmission`, `GetBountyCount`, `GetSubmissionCount`, `Render`).

Phase 1 implements state types + authorization + state-transition validation. Funding verification, escrow accounting and one-time settlement land in Phase 3; review in Phase 4; Passport settlement in Phase 5; disputes in Phase 6.

Two findings that shaped Phase 1 (both verified against the Gno v1.8.1 source in `~/.gno/gno`):

- **Caller identity is `cur.Previous().Address()`**, not the old `std.GetOrigCaller()` — the latter no longer exists in v1.8.1. The realm follows the current convention from `docs/resources/effective-gno.md` and `gno-interrealm.md`.
- **There is no wall-clock API in Gno v1.8.1** — `chain/runtime` exposes `ChainHeight()` only. Deadlines and timestamps are therefore **block heights**, not unix seconds. The frontend will convert heights to dates at display time.

`Render` prints counts only: per the Gno security guide, user-supplied strings are never written into rendered output.

### Realm tests

```bash
export PATH="$HOME/.gno/bin:$PATH" GNOROOT="$HOME/.gno/gno"
cd gno/r/bountyrail
gno fmt ./... && gno lint ./... && gno test ./...
```

10 tests, all passing (create/get, validation, non-owner update/close, owner update before work begins, submit requires open bounty + evidence, approve/reject authorization + double-approve refusal, reject doesn't pay or close, close blocked by pending submission, profile zero-record + submission counting).

## Frontend

```bash
cd frontend
npm install
npm run dev      # http://localhost:3000
npm run build    # production build (verified: 11 routes, tsc + eslint clean)
```

Pages (blueprint §8): `/` landing, `/bounties` marketplace, `/bounties/[id]` details, `/bounties/new` create form, `/dashboard` developer dashboard, `/passport/[address]` Contribution Passport, `/review/[id]` submission review, `/escrow` escrow dashboard. Every page carries a Phase 1 notice where live data is still pending. The create form is real UI but its submit is disabled until the realm's `CreateBounty` call is wired in Phase 2.

## Toolchain setup

```bash
# Binaries (v1.8.1, linux/amd64) — the one-line installer hit a GitHub API 403
# in this sandbox, so the release binaries were downloaded directly and
# checksum-verified against the release CHECKSUMS.txt:
mkdir -p ~/.gno/bin
for b in gno gnokey gnodev; do
  curl -fsSL -o ~/.gno/bin/$b \
    https://github.com/gnolang/gno/releases/download/v1.8.1/${b}_linux_amd64
  chmod +x ~/.gno/bin/$b
done
export PATH="$HOME/.gno/bin:$PATH"

# Stdlibs: the standalone binaries need the Gno source tree.
git clone --depth 1 --branch v1.8.1 https://github.com/gnolang/gno.git ~/.gno/gno
export GNOROOT="$HOME/.gno/gno"

gno version && gnokey version   # both v1.8.1
```

Local devnet smoke test (verified):

```bash
cd gno/r/bountyrail && gnodev .
# gnoweb at http://localhost:8888 — realm loads at /r/bountyrail/bountyrail
# local RPC at http://localhost:26657
```

## Roadmap (blueprint §10)

1. ✅ **Foundation** — repo, Next.js shell, realm skeleton, toolchain. Exit: frontend runs; realm compiles locally.
2. **Core bounty** — create/browse/update/close against realm state.
3. **Funding & escrow** — safe funding verification, escrow accounting, one-time settlement.
4. **Contributions** — submissions, evidence references, review + decision history.
5. **Reputation** — Contribution Passport from settled work only.
6. **Disputes** — challenge process + settlement lock.
7. **Integration** — Adena wallet, frontend↔realm, indexing.
8. **Hardening** — edge-case tests, security review, responsive polish.
9. **Submission** — Onyx deployment, README, demo, tx evidence, video.

## Hackathon

Gnome Tavern Hackathon (DoraHacks) — submissions close **Fri 18 Dec 2026 01:00 UTC (02:00 WAT)**. $40,000 pool: $10,000 upfront (1st $2,000, 2nd $1,000, 14× $500 Builder Awards) + up to $30,000 retention. Judging: Technical 40% / User appeal 20% / Creativity 20% / Docs + demo 20%. Required: live Gno.land testnet deployment, public repo, genuine Gno realm/package, README, demo video (required).

## License

MIT — see `LICENSE` (GitHub license template).
