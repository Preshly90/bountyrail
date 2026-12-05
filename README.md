# BountyRail

**Proof of Work. Proof of Contribution. Fair Rewards.**

Decentralized contribution marketplace on [Gno.land](https://gno.land/) — projects publish funded tasks, developers submit verifiable work, reviewers approve it, and rewards are released transparently. Every completed contribution builds a portable, verifiable record: the **Contribution Passport**.

Built for the **Gnome Tavern Hackathon** (DoraHacks). Solo entry by London Precious ([@preshly90](https://github.com/Preshly90)).

> **Status: Phase 3 — Funding and escrow (2026-12-05).** Funding verification, escrow accounting and one-time settlement are built, tested and proven live on local gnodev (full cycle: fund → open → submit → approve → release, plus refund). The realm is **not yet deployed to Onyx testnet** (waits on the deployer's Adena wallet — Phase 9), so the production marketplace shows an honest "not deployed yet" notice until then. No mocked chain data is presented as real.

## Architecture

| Layer | Implementation |
|---|---|
| Frontend | Next.js 16 (App Router) + TypeScript + Tailwind v4 — `frontend/` |
| Wallet | Adena extension — `@adena-wallet/sdk@0.1.3`, wired in Phase 2 ([adena.app](https://adena.app/)) |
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

Operations (blueprint §7): `CreateBounty`, `UpdateBounty`, `CloseBounty`, `SubmitContribution`, `ApproveContribution`, `RejectContribution`, `FundBounty`, `OpenBounty`, `ReleaseReward`, `RefundBounty`, `GetBounty`, `GetDeveloperProfile` (+ `GetSubmission`, `GetSettlement`, `GetBountyCount`, `GetSubmissionCount`, `GetSettlementCount`, `Render`).

Phase 1 implements state types + authorization + state-transition validation. Phase 3 adds funding verification, escrow accounting and one-time settlement (see below); review lands in Phase 4; Passport settlement in Phase 5; disputes in Phase 6.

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

10 tests, all passing (create/get, validation, non-owner update/close, owner update before work begins, submit requires open bounty + evidence, approve/reject authorization + double-approve refusal, reject doesn't pay or close, close blocked by pending submission, profile zero-record + submission counting). Phase 3 adds 11 more (21 total): exact funding opens the bounty; under/over/wrong-denom funding rejected; non-owner funding rejected; crossing happy path via a live `cur`; funding through an intermediate code realm rejected (the bypass test from the Gno docs); release validation + pays-once with real banker balances; refund exact + refusals (draft / non-owner / pending / approved); close refused while escrow is held.

## Frontend

```bash
cd frontend
npm install
npm run dev      # http://localhost:3000
npm run build    # production build (verified: 11 routes, tsc clean)
npm test         # 23 unit tests (tsx + node:test)
```

Pages (blueprint §8): `/` landing, `/bounties` marketplace, `/bounties/[id]` details, `/bounties/new` create form, `/dashboard` developer dashboard, `/passport/[address]` Contribution Passport, `/review/[id]` submission review, `/escrow` escrow dashboard. Dashboard, Passport and review still carry honest Phase 1 notices — their flows land in Phases 4–5; the escrow dashboard is live from Phase 3.

### Phase 2 — Core bounty (2026-12-05)

- **Reads (`src/lib/gno.ts`):** raw Tendermint RPC `abci_query` — `vm/qeval_json` for `GetBountyCount()` / `GetBounty(id)` (Amino TypedValues: ints are base64 little-endian int64, `N` omitted when 0; structs come back as RefValues) and `vm/qobject_json` for the struct fields in declaration order. `listBounties()` is 1 + 2N calls (count, then qeval + qobject per bounty); a `ListBounties` realm helper is a known Phase 8 optimisation. A missing realm surfaces as `RealmNotDeployedError` (Gno's `InvalidPkgPathError` / "package not found") and the marketplace says so instead of showing sample data.
- **Deadlines are block heights** (Gno has no wall-clock API). The UI converts with the chain's measured block time (Onyx ≈ 3.4 s/block, measured live; falls back to 3.4 s) plus a 30-block safety margin, and displays the estimated date next to the height.
- **Writes (`src/lib/adena.ts` + `src/components/WalletProvider.tsx`):** Adena extension via the official SDK — connect, network switch/add for `onyx-1`, then `TransactionBuilder` + `broadcastTransaction({ broadcastType: COMMIT })` with a standard `/vm.m_call` MsgCall (`caller`, `send: ""`, `max_deposit: ""`, `pkg_path`, `func`, `args`). Gas is measured per call in `src/lib/config.ts` (Phase 3 raised `gasWanted` to 8,000,000 after the release proved 5M insufficient). Create → poll `GetBountyCount` until it moves, then navigate to the new bounty; update/close → poll `GetBounty` until the change is visible. Realm errors (e.g. "caller is not the bounty owner") are surfaced from `deliver_tx`.
- **Verified live:** `scripts/verify-phase2.ts` runs the same read code against a chain — local gnodev: count 2, both bounties read back (fresh draft #2 "Add a ListBounties realm helper", 50 GNOT, created tx `7/G/M8ZBm80SY5MBCU5Y9MEv9xSABjl4Auz9CBhhDNw=`; closed #1), `getBounty(999999)` fails closed with "bounty not found". Onyx testnet: chain reachable at height 1,632,797, realm correctly reported not deployed. Tests use the real captured gnodev payloads as fixtures (`src/lib/__fixtures__/`). Production build passes (11 routes); dev server smoke-tested 200 on `/`, `/bounties`, `/bounties/new`, `/bounties/2` with the Phase 2 badge and Connect Adena in the header.
- **Still blocked:** testnet deployment waits on the user's own Adena wallet address (realm deploys under `gno.land/r/<his g1>/bountyrail`); the Adena click-through in a real browser cannot be tested from this sandbox (no extension) — the identical MsgCall is proven via `gnokey maketx call`, and the UI's message builders are asserted equal to it in tests. No wallet was created and no faucet funds claimed for the user.

### Phase 3 — Funding and escrow (2026-12-05)

- **Funding verification (the mechanism):** a funding call must be a direct EOA call (`cur.Previous().IsUserCall()`) with the exact budget attached as origin-send coins (`unsafe.OriginSend()`). With a direct EOA caller the `-send` coins are guaranteed to have landed at the realm's address, so the origin-send envelope *is* the proof of receipt — the realm never trusts a claimed amount. Underpayment, overpayment and wrong denominations are all rejected before any state changes, so escrow always holds exactly the budget. The bypass this blocks: an intermediate contract or `maketx run` script consuming the origin-send envelope and calling the realm with coins it kept — `IsUserCall()` rejects it (`IsUser()` would not: it accepts `maketx run` ephemeral realms). Basis: Gno v1.8.1 source + `docs/resources/effective-gno.md` ("Verifying inbound Coin payments") and `gno-security-guide.md` §5.5, verified in `~/.gno/gno`. A code realm cannot pull coins from a caller (no transferFrom in Gno) — payment is push-only via `-send`.
- **Escrow accounting:** funded rewards are held by the realm (`FundedAmount` on the bounty, coins at the realm address). `ReleaseReward` pays only an approved submission's developer, appends a `Settlement` record (submission, bounty, recipient, amount, paid block height), zeroes the escrow and marks the bounty `paid` — a second release for the same submission fails (`errAlreadyPaid`). Release is open to any caller: the payout can only go to the approved developer, so there is no griefing angle. `RefundBounty` (owner-only, new in Phase 3) is the only unwind: it returns the escrow and closes the bounty, refused while a submission is pending or approved; `CloseBounty` now refuses while escrow is held, so funds can never strand.
- **Frontend (`src/lib/adena.ts` / `src/lib/gno.ts` / `app/bounties/[id]` / `app/escrow`):** `buildMsgCall` takes an optional `send` (default `""`); `buildFundBountyCall` attaches `"<budget>ugnot"`; `buildOpenBountyCall`, `buildReleaseRewardCall`, `buildRefundBountyCall` added; all builders unit-tested. The bounty page shows Fund (owner, draft, confirm dialog with the exact budget) and Open (owner, funded) buttons and polls realm state until the change lands; funded/open status reads from the realm. New reads: `getSettlement` / `getSettlementCount` / `listSettlements`, `getSubmission` / `getSubmissionCount` / `listSubmissions` with `parseSettlement` / `parseSubmission` asserted against real captured gnodev payloads. The escrow page shows real totals — funded (sum of escrowed balances), pending release (approved submissions with no settlement), released (sum of settlement amounts), disputed — plus a settlements table; before deployment it says so instead of showing zeros.
- **Gas finding (broke the old cap):** the release used **5,183,156 gas — more than the old 5,000,000 `gasWanted`**, so the first live release failed with "out of gas" (the payout event was visible in simulation, but the tx was not committed). `GAS_WANTED` is now **8,000,000** with an 8,000 ugnot fee (chain minimum 1 ugnot / 1000 gas). Measured on gnodev: create 3,519,269, fund 4,139,216, open 3,470,887, submit 4,287,465, approve 4,047,420, refund 4,142,270, release 5,183,156. Note: `findBounty`/`findSubmission` are linear scans, so gas grows slowly with the number of bounties/submissions — re-measure past a few hundred bounties.
- **Verified live (local gnodev, full cycle on bounty #3, 1 GNOT budget):** create tx `jV3+KclkKQ6Vg+VOy/pWtigF60mtNeB6xHGP3RQ6fY4=`; underfund 999,999 / overfund 1,000,001 / wrong-denom `gnot` / non-owner fund all rejected, bounty stayed `draft`; fund tx `+M7GKmcsh6gvJOiCeKxnMLE5CbbNPAtw467LXBKhTTI=` → `funded`, realm balance exactly 1,000,000 ugnot; double-fund rejected; open tx `BgGlsU3rbYsQV8AIfqXyG6EOPaktnljC9Xd7SH54P/M=` → `open`; submit tx `s2+2V+npOj2uLGGwqE2ovOQ7cYNLkwQLuOQ5yZ/l0sw=`; approve tx `DYbSrcEfafL+KcTMyxPuKTwhPKo+xrOP23bDVTds5hg=` → `approved`; release tx `6BF4504C783F5EE2E2292CBC88B296AF5D51702DCC66313E844138DFD6CC0F49` (height 21, gas 5,183,146) → settlement #1 (submission #1, bounty #3, developer `g1pl9e73xddartey27gcm5asqyhfhswu89l44qun`, 1,000,000 ugnot, paid block 21), bounty `paid` with zero escrow, developer balance +1,000,000 exactly, realm balance back to 0; double-release refused ("reward has already been released for this submission"). Refund path on bounty #4 (0.5 GNOT): fund → refund tx `0ZGVq0aVBqbXLyPyHRE5JDDvOSuPBt/+4ph6ZAq50IA=` → `closed`, owner refunded exactly 500,000 (minus the 5,000 gas fee on that tx); double-refund refused. `scripts/verify-phase3.ts` (same read code as the UI) passes 11/11 locally; Onyx `--expect-missing` passes (chain reachable at height 1,633,287, realm correctly not deployed). Realm tests 21/21, frontend tests 23/23, tsc clean, build passes.
- **Probe keys (local gnodev only):** the pre-existing `_default` key is Gno's well-known integration test account (public test mnemonic in the Gno repo); its keybase entry was re-imported with password `probe1234` after the original password proved unrecoverable — same address, same key material, nothing lost. Developer key `probe-dev` (`g1pl9e73xddartey27gcm5asqyhfhswu89l44qun`, password `probe1234`) was created fresh and funded with 10 GNOT from `_default`. These are throwaway local-dev keys, never the user's wallet.
- **What Phase 4 needs:** the approval flow already exists (`ApproveContribution`); Phase 4 wires submission + review UI to it and calls `ReleaseReward` from the review page once an approval lands (release is callable by anyone, so no new realm op is needed — just the button + settlement display). Dispute handling (Phase 6) will need a way to hold a release while a dispute is open.

Environment (all public, no secrets):

```bash
NEXT_PUBLIC_GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443   # or http://localhost:26657 for gnodev
NEXT_PUBLIC_GNO_CHAIN_ID=onyx-1                                  # or dev
NEXT_PUBLIC_REALM_PATH=gno.land/r/bountyrail/bountyrail          # or gno.land/r/<g1>/bountyrail on Onyx
NEXT_PUBLIC_GNOWEB_URL=https://latest.testnets.gno.land
```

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
2. ✅ **Core bounty** — create/browse/update/close against realm state (2026-12-05).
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
