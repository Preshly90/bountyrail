# BountyRail

**Proof of Work. Proof of Contribution. Fair Rewards.**

Decentralized contribution marketplace on [Gno.land](https://gno.land/) — projects publish funded tasks, developers submit verifiable work, reviewers approve it, and rewards are released transparently. Every completed contribution builds a portable, verifiable record: the **Contribution Passport**.

Built for the **Gnome Tavern Hackathon** (DoraHacks). Solo entry by London Precious ([@preshly90](https://github.com/Preshly90)).

> **Status: Phase 6 — Disputes (2026-12-05).** The challenge process is built, tested and proven live on local gnodev: a developer whose submission was rejected can dispute it (which locks the bounty), and only the bounty owner resolves — upholding the rejection or overturning it into an approval that releases exactly once. Dispute history feeds the Passport. The realm is **not yet deployed to Onyx testnet** (waits on the deployer's Adena wallet — Phase 9), so the production marketplace shows an honest "not deployed yet" notice until then. No mocked chain data is presented as real.

## Architecture

| Layer | Implementation |
|---|---|
| Frontend | Next.js 16 (App Router) + TypeScript + Tailwind v4 — `frontend/` |
| Wallet | Adena extension — `@adena-wallet/sdk@0.1.3`, wired in Phase 2 ([adena.app](https://adena.app/)) |
| On-chain logic | Gno realm — `gno/r/bountyrail/` |
| Network | Gno.land **Onyx testnet** (chain ID `onyx-1`) |
| Evidence storage | IPFS / content-addressed store (hash on-chain) — Phase 4 records the link/hash; full IPFS upload is Phase 7 |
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

Phase 1 implements state types + authorization + state-transition validation. Phase 3 adds funding verification, escrow accounting and one-time settlement; Phase 4 adds submission rules, approval/rejection with recorded reasons and the review UI (see below); Passport settlement in Phase 5; disputes in Phase 6.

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

10 tests, all passing (create/get, validation, non-owner update/close, owner update before work begins, submit requires open bounty + evidence, approve/reject authorization + double-approve refusal, reject doesn't pay or close, close blocked by pending submission, profile zero-record + submission counting). Phase 3 adds 11 more (21 total): exact funding opens the bounty; under/over/wrong-denom funding rejected; non-owner funding rejected; crossing happy path via a live `cur`; funding through an intermediate code realm rejected (the bypass test from the Gno docs); release validation + pays-once with real banker balances; refund exact + refusals (draft / non-owner / pending / approved); close refused while escrow is held. Phase 4 adds 4 more (25 total): duplicate-submission rule, approve with reason, second approval refused, release blocked when disputed. Phase 5 adds 1 more (26 total): profile updated on settlement only — approval alone and rejection earn nothing, two settlements accumulate exactly. Phase 6 adds 11 more (37 total): open requires a rejected submission + own developer + in-play bounty + non-empty reason; only-developer, only-resolver, release/approve/reject blocked while disputed, both resolution outcomes with real money movement, double-dispute refused, dispute on paid refused, overturn with another approval refused, reject blocked while disputed, and a resolved dispute is final (re-dispute refused).

## Frontend

```bash
cd frontend
npm install
npm run dev      # http://localhost:3000
npm run build    # production build (verified: 11 routes, tsc clean)
npm test         # 31 unit tests (tsx + node:test)
```

Pages (blueprint §8): `/` landing, `/bounties` marketplace, `/bounties/[id]` details, `/bounties/new` create form, `/dashboard` developer dashboard, `/passport/[address]` Contribution Passport, `/review/[id]` submission review, `/escrow` escrow dashboard. The review page is live from Phase 4; the Passport is live from Phase 5; the escrow dashboard is live from Phase 3. The dashboard still carries its honest Phase 1 notice — its flows land in Phase 7.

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

### Phase 4 — Contributions (2026-12-05)

- **Realm rules (blueprint §5/§7):** (a) **One live submission per developer per bounty** — a second `SubmitContribution` while the developer already has a `pending` or `disputed` submission on that bounty is refused with `errDuplicateSubmission`; a `rejected` submission is decided, so resubmission after rejection is explicitly allowed (and tested). (b) **`ApproveContribution` takes a `reason` string** (≤ 1000 chars, stored on the `Submission`) — the old one-arg crossing signature is gone; changing it means old gnodev replay txs that called approve fail on reload (dev-only artifact: on a real chain, history is immutable, and the realm is not deployed to testnet yet). (c) **Single-winner guard** — `approveContribution` refuses unless the bounty status is `Submitted`, so a second approval cannot flip a `Paid` bounty back to `Approved`. (d) **Dispute seam (for Phase 6):** `releaseReward` refuses while the bounty status is `Disputed`, checked *before* the `Approved` check so the lock can actually fire; nothing about the current release flow is hard-coded as unconditional — the release path reads status every time and the lock slots straight in. Realm tests 25/25 (new: `TestDuplicateSubmissionRule`, `TestApproveWithReason`, `TestSecondApprovalRefused`, `TestReleaseBlockedWhenDisputed` — the dispute status is seeded directly in the test since disputes don't exist until Phase 6).
- **Frontend (`src/lib/adena.ts` / `src/lib/gno.ts` / `app/bounties/[id]` / `app/review/[id]`):** `buildSubmitContributionCall`, `buildApproveContributionCall` (now two args: id + reason), `buildRejectContributionCall` added, all unit-tested against the real MsgCall shape. New read `listSubmissionsForBounty(bountyId)`. The bounty page has a real submit form (evidence hash ≤ 200 chars and/or evidence link ≤ 500 chars, at least one required; IPFS upload is a Phase 7 item — the form records the reference/hash now) plus a "Submissions & decisions" section (status, evidence, reason, created/decided heights with estimated dates, settlement display, link to the review page). The review page is rewritten as a client component: the configured reviewer approves/rejects with a reason on pending submissions, then a Release reward button calls `ReleaseReward` (callable by anyone, payout only to the approved developer) and shows the settlement; a disputed bounty shows a lock banner; non-reviewers see read-only.
- **Gas measured on gnodev (Phase 4 probe):** submit 4,062,416, approve 3,763,695, reject 3,772,121, release 4,903,137 — all inside the 8,000,000 `gasWanted` cap set in Phase 3.
- **Verified live (local gnodev, fresh chain, full cycle on bounty #1, 1 GNOT budget — `/tmp/probe-phase4.sh`):** create tx `5glIt6r5jHsr8bhFTPp5C6uwSURD8OBjmxQTNPWUk/I=`; submit-to-draft rejected; fund exact + open; submit #1 (dev A) tx `71eYEQqZXmctSNSQPyu86b2Amo/JuP74odeKSPlj1w0=`; **duplicate submit by dev A rejected**; submit #2 (dev B); **unauthorized approve by dev B rejected** (only the configured reviewer can approve); reject #2 tx `0P1dHl14NSwlCBrNmyEX53L1+YlJHMt4RDhrC/hN7ew=` with reason "does not meet criteria" — bounty stayed `submitted`, **release of the rejected submission refused** (no payment, escrow untouched); resubmit by dev B after rejection → submission #3 (allowed); approve #1 tx `fjUxkjfV5PG4sqbmJIEfrvn6OgewOy9XtDqG4eLbB5k=` with reason "meets all acceptance criteria" → `approved`; **double-approve refused**; **second approval (#3) refused** (bounty decided); release tx `6X0+XkgORVeCBjiDO7L/v8UsI38EQ5fpZNrr2KFZUrw=` (height 23) → settlement #1 (submission #1, bounty #1, developer `g1pl9e73xddartey27gcm5asqyhfhswu89l44qun`, 1,000,000 ugnot, paid block 23), developer balance +1,000,000 exactly (9,999,999,691,000 → 10,000,000,691,000 ugnot), realm balance 1,000,000 → 0, bounty `paid`; **double-release refused**. Final counts: 1 bounty, 3 submissions, 1 settlement. `scripts/verify-phase4.ts` (same read code as the UI) passes 15/15 locally; Onyx `--expect-missing` passes (chain reachable at height 1,633,491, realm correctly not deployed). Realm tests 25/25, frontend tests 26/26, tsc clean, build passes, dev server smoke-tested 200 on `/`, `/bounties`, `/bounties/1`, `/bounties/new`, `/review/1`, `/escrow`, `/dashboard`.
- **Note on gnodev state:** the fresh chain restarted for the Phase 5 probe holds only the Phase 5 probe state (bounties #1–2, submissions #1–3, settlement #1; replayable via the local `probe-phase5.sh` at the repo root — not committed, it carries the throwaway probe-key password). The Phase 2/3/4 probe states were wiped by restarts and a `/tmp` wipe — their evidence remains in this README; nothing was lost that the repo doesn't already record. A second developer key `probe-dev2` (`g1whhz2y8wl9s25f6cf3wakr2lgrm80ly5498cy3`, password `probe1234`, funded 10 GNOT) was created for the two-developer probes.
- **What Phase 5 needs:** `Contribution Passport` — derive a developer's record from **settled work only** (`GetSettlement` / `listSettlements`, never from submissions alone), showing completed bounties, amounts paid and the settlement heights; wire the `/passport/[address]` page to those reads and drop its Phase 1 notice.

### Phase 5 — Reputation (2026-12-05)

- **Realm fix (the gap Phase 5 closed):** `GetDeveloperProfile` existed since Phase 1, but `releaseReward` never updated `Completed` / `TotalEarned` — the profile only ever counted submissions, so a settled developer still showed zero earned. `releaseReward` now updates the recipient's profile (`Completed++`, `TotalEarned += budget`) in the same transaction as the settlement record, so the Passport is settlement-derived by construction: approval alone and rejection can never earn reputation (proven in `TestProfileUpdatedOnSettlement`).
- **Reads (`src/lib/gno.ts`):** `parseDeveloperProfile` / `getDeveloperProfile` / `isGnoAddress` / `buildPassport` / `getPassport`. Two wire shapes (found live, not from docs): a profile that exists in realm state comes back as a RefValue (resolve via qobject); a fresh zero record for an unknown address comes back as an inline StructValue whose Fields ride along in the qeval result — `getDeveloperProfile` handles both, and the probe's first three "failures" were the probe helper not handling zero ints / the inline shape, not the realm. `buildPassport` is pure: entries derive ONLY from settlements (joined with their submission + bounty for the inspectable record); disputed submissions are listed separately, never as entries.
- **Frontend (`app/passport/[address]/page.tsx`):** rewritten as a live client component (params-as-props pattern, same as the review page — `useParams` breaks the build's prerender). Stats (completed, rewards earned, submissions, disputes), an integrity check (profile totals vs the settlement list — a mismatch shows an amber warning, settlements authoritative), completed-work entries with bounty link, amount, paid height + estimated date, verifying reviewer, evidence link/hash and approval reason, plus a dispute-history section that is honestly empty until Phase 6. Invalid addresses get an error card instead of a realm query; the Phase 1 notice is gone.
- **Verified live (local gnodev, fresh chain, full cycle — local probe script `probe-phase5.sh` + `scripts/verify-phase5.ts` 14/14):** bounty #1 (1 GNOT) settled to dev A → profile 1 completed / 1,000,000 ugnot earned / 1 submission; bounty #2: dev B rejected → profile 0 / 0 / 1; dev A approved-but-unpaid on bounty #2 → profile still 1 / 1,000,000 / 2 submissions; unknown address → zero profile. `getPassport(dev A)` returns exactly one entry (settlement #1, exact amount, submission #1 approved with reason, bounty "Phase 5 probe bounty", reviewer `_default`); `getPassport(dev B)` returns zero entries. Onyx `--expect-missing` passes (chain reachable at height 1,633,853, realm correctly not deployed). Realm tests 26/26, frontend tests 31/31, tsc clean, build passes, dev server smoke-tested 200 on `/`, `/bounties`, `/passport/<dev A>`, `/passport/<dev B>`, `/passport/notanaddress`, `/escrow`, `/dashboard`.
- **What Phase 6 needs:** disputes — `OpenDispute` / `ResolveDispute` realm operations, the settlement lock already in place (`releaseReward` refuses while Disputed), dispute history feeding the Passport's dispute section.

### Phase 6 — Disputes (2026-12-05)

- **The rule, stated plainly:** only a REJECTED submission can be disputed, and only by its own developer (an approved submission is on its way to payment; the owner appointed the reviewer, so the owner does not second-guess their own reviewer's approval; a pending submission has no decision to challenge; a settled submission is final). The bounty must still be in play (Submitted, or Approved because another submission won); Paid/Closed/Disputed bounties refuse. One open dispute per bounty. **Resolver for the MVP = the bounty owner** — the reviewer cannot judge their own decision; a dedicated resolver role named at creation is future work. Resolution is binary: **uphold** (rejection stands, submission back to Rejected, bounty restored to its pre-dispute status stored on the dispute record, escrow intact) or **overturn** (submission becomes Approved with the resolver's reason as the operative decision reason, bounty becomes Approved, reward releasable exactly once). Overturn is refused when another submission on the bounty is already approved (single-winner MVP — `errAlreadyApproved`). **A resolved dispute is final** — the same submission cannot be challenged a second time, even after an uphold returns it to Rejected (the developer may still submit corrected work).
- **Realm (`gno/r/bountyrail/bountyrail.gno`):** `Dispute` record (ID, SubmissionID, BountyID, Disputer, Reason, Status open/upheld/overturned, Resolution, PrevBountyStatus, OpenedAt, ResolvedAt), `OpenDispute` / `ResolveDispute` + `GetDispute` / `GetDisputeCount` / `GetDisputeBySubmission` (panics when none open). New errors: `errDisputeNotFound`, `errNotDisputer`, `errNotResolver`, `errAlreadyDisputed`, `errAlreadyApproved`, `errEmptyReason`. `releaseReward`'s Disputed check moved to the very top (right after finding submission + bounty) so any release while disputed names the dispute; `rejectContribution` gained the same Disputed check as `approveContribution`. `resetState()` in tests also clears `disputes`.
- **Reads (`src/lib/gno.ts`):** `parseDispute` / `getDispute` / `getDisputeCount` / `listDisputes` / `getDisputeBySubmission` (returns null when none open — the realm panic is the normal no-dispute case) / `listDisputesForBounty`; `Passport` gained `disputes: PassportDispute[]` (dispute + its submission + bounty, newest first) — the dispute-history section is now fed by real records instead of the honestly-empty placeholder. **Writes (`src/lib/adena.ts`):** `buildOpenDisputeCall` / `buildResolveDisputeCall` (bool arg as `"true"`/`"false"`, proven live via gnokey).
- **Frontend:** review page — the rejected submission's developer sees an "Open a dispute" form; the open dispute shows who disputed, why and when, with the owner's resolve controls (decision reason + Uphold rejection / Overturn — approve); a lock banner names the dispute while open; resolved disputes show their outcome on the submission. Bounty page — a Disputes section lists every dispute with its decision. Passport — the dispute-history section now lists each dispute the developer opened with who disputed, the rejection context, the decision and its outcome. No mocked data anywhere.
- **Verified live (local gnodev, fresh chain, full cycle — local probe script `probe-phase6.sh` + `scripts/verify-phase6.ts` 24/24):** bounty #1 (1 GNOT): dev A #1 approved, dev B #2 rejected, dev C #3 pending → dev B disputes #2 ("my work also met the criteria", tx `Isq+fjRSa2OqKtP34+ACNCMhR/C5uznMAbM+li0vFYg=` height 25) → release/approve/reject all refused while open (14/14 expected refusals in the probe) → owner upholds (tx `9Xkwch49w2+7MGZ79IELZVhCajPMUhyQnfVb5+txqFM=` height 27, "rejection was correct") → bounty back to Approved, #2 Rejected → release pays dev A exactly 1,000,000, double-release refused. Bounty #2 (1 GNOT): dev B #4 rejected → disputes #4 (tx `hlbmF7SeQcpv595XvUq/shSY46Hye9zcV1nPtuy7HhM=` height 41) → owner overturns (tx `EOZc2igAQQ1j84lud7TmnWxZXZDLrwR38YgmNDy5Vq0=` height 43, "work does meet the criteria after all") → #4 Approved → release pays dev B exactly 1,000,000, double-release/double-resolve/dispute-on-settled refused. Final state: 2 bounties (both paid), 4 submissions (#1 approved, #2 rejected, #3 pending, #4 approved), 2 settlements (2,000,000 total), 2 disputes; dev A 1/1,000,000/1, dev B 1/1,000,000/2. `getPassport(dev B)` returns both disputes with context; the upheld rejection is not an entry. Realm tests 37/37, frontend tests 37/37, tsc clean, build passes, dev server smoke-tested 200 on `/review/1`, `/bounties/1`, `/passport/<dev B>`. Lint still shows the 4 pre-existing `react-hooks/set-state-in-effect` errors in Phase 2–4 pages (untouched — Phase 8 candidate).
- **Note on gnodev state:** editing a realm source while gnodev runs triggers a realm reload that replays the recorded transactions at height 0 — all `now()`-derived heights (CreatedAt/OpenedAt/ResolvedAt) become 0 while the logical state survives. The probe + verify numbers above come from a fresh chain run *after* the last realm edit, with no edits in between; re-running `probe-phase6.sh` on a fresh gnodev reproduces them exactly (heights 25/27/41/43). A third probe key `probe-dev3` (`g1zkvd53mk82wflqve9r9p2ev2z63umyxehuk7k9`, password `probe1234`, funded 10 GNOT) was created for the three-developer probe.
- **What Phase 7 needs:** Adena wallet integration, frontend↔realm flows end to end, indexing.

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
3. ✅ **Funding & escrow** — safe funding verification, escrow accounting, one-time settlement (2026-12-05).
4. ✅ **Contributions** — submissions, evidence references, review + decision history (2026-12-05).
5. ✅ **Reputation** — Contribution Passport from settled work only (2026-12-05).
6. ✅ **Disputes** — challenge process + settlement lock (2026-12-05).
7. **Integration** — Adena wallet, frontend↔realm, indexing.
8. **Hardening** — edge-case tests, security review, responsive polish.
9. **Submission** — Onyx deployment, README, demo, tx evidence, video.

## Hackathon

Gnome Tavern Hackathon (DoraHacks) — submissions close **Fri 18 Dec 2026 01:00 UTC (02:00 WAT)**. $40,000 pool: $10,000 upfront (1st $2,000, 2nd $1,000, 14× $500 Builder Awards) + up to $30,000 retention. Judging: Technical 40% / User appeal 20% / Creativity 20% / Docs + demo 20%. Required: live Gno.land testnet deployment, public repo, genuine Gno realm/package, README, demo video (required).

## License

MIT — see `LICENSE` (GitHub license template).
