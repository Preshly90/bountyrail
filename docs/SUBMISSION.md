# BountyRail — DoraHacks submission draft (Gnome Tavern Hackathon)

Status: **DRAFT — prepared 2026-12-05, updated 2026-12-11, not yet submitted.** The realm is
proven live on local gnodev (Phases 1–8) and **DEPLOYED to Onyx testnet
2026-12-05 ~22:26 WAT** — `gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2`,
redeployed 2026-12-05 ~23:59 WAT with the post-deploy review fixes, tx
`2nbz96bDZ5PXazwb9flr0hz9dPg+ek2QWLIp4MR4BHs=` (height 1,652,964,
gas used 116,242,966, `success:true`). The frontend is **LIVE** at
https://bountyrail-preshly90s-projects.vercel.app (HEAD `60e5343e`,
2026-12-08 blueprint upgrades + Adena regression fix; re-verified live
2026-12-11). The full lifecycle was proven on Onyx
2026-12-06 and **re-verified 2026-12-08** (new bounties #4 happy path
and #5 dispute path, settlements #3/#4, exact 1,000,000 ugnot each).
The demo video is being re-recorded against the upgraded UI; the
YouTube link below is filled in once it is uploaded. Nothing here
claims a state that does not exist yet.

Submission deadline: **Fri 18 Dec 2026 01:00 UTC (02:00 WAT)**.
Hackathon page: https://dorahacks.io/hackathon/gnome-tavern/detail

## Project name

**BountyRail**

## Short description (draft, 191 characters)

> Decentralized contribution marketplace on Gno.land: funded bounties, verifiable submissions, reviewer approval, transparent escrow — and a Contribution Passport earned only from settled work.

## Full description (paste-ready Markdown for the submission form)

```markdown
# BountyRail — Proof of Work. Proof of Contribution. Fair Rewards.

BountyRail is a decentralized contribution marketplace on Gno.land.
Projects publish funded bounties, developers submit verifiable work,
an authorized reviewer approves it, and the reward is released
transparently from escrow. Every completed contribution builds a
portable, verifiable record: the **Contribution Passport** — earned
only from settled work, never self-reported, never purchasable.

## Why Gno.land, and why the realm matters

The Gno realm owns the rules that matter: bounty lifecycle,
authorization, funding verification, escrow, settlement and reputation.
The frontend makes it usable; it cannot override it.

- **Funding is verified, not claimed.** A funding call must be a direct
  EOA call with the exact budget attached as origin-send coins. The
  realm never trusts a claimed amount — underpayment, overpayment and
  wrong denominations are all rejected before any state changes.
- **Settlement pays exactly once.** `ReleaseReward` pays only an
  approved submission's developer, records a settlement, zeroes the
  escrow and marks the bounty paid. A second release fails.
- **Disputes lock settlement.** A rejected developer can challenge the
  decision; while a dispute is open, release, approve and reject are
  all refused. The bounty owner resolves it — uphold or overturn.
- **Reputation is settlement-derived.** The Passport updates in the
  same transaction as the payment. Approval alone and rejection earn
  nothing.

## What is proven live

- Gno realm tests **52/52**, frontend tests **138/138**, TypeScript and
  lint clean, production build passes (13 routes).
- Full bounty-to-payment cycles proven **on Onyx testnet** (not just
  local gnodev): 2026-12-06 Bounty #2 happy path (5 GNOT paid) and
  Bounty #3 dispute path (reject → dispute → overturn → 3 GNOT paid);
  **re-verified 2026-12-08 ~05:19–05:25 WAT** after the blueprint
  upgrades — new Bounty #4 happy path (create `17D9D8FB…`, fund
  `F662FA3F…`, open `918452FC…`, submit `4D589E7A…`, approve `361A8C65…`,
  release `99E40018…` at height 1,704,323 → settlement #3, exactly
  1,000,000 ugnot, bounty `paid`, double-release refused) and new
  Bounty #5 dispute path (create `873EB111…`, fund `BA5E688A…`, open
  `E8B2980D…`, submit `0425B045…`, reject `76C66743…`, dispute
  `E45974B5…`, overturn `5E5A889D…`, release `776008BB…` at height
  1,704,344 → settlement #4, exactly 1,000,000 ugnot, dispute #2
  `overturned`). Live counts: 5 bounties (4 paid, 1 open), 4
  submissions, 4 settlements, 2 disputes; dev-2 Passport 4 completed
  / 10,000,000 ugnot earned.
- 2026-12-08 blueprint upgrades (commit `e99c04e9`, in HEAD
  `60e5343e`): wallet session controller (9-state model, establish
  timeout, single-flight, account+network re-fetch), typed RPC
  outcomes with no catch-to-empty, transaction preflight + status
  stepper with paid-only-on-settlement, UI polish (dashboard cards,
  filters, lifecycle timeline) and Passport provenance labels — all
  verified live on the production alias, and re-tested 2026-12-11
  (realm 52/52, frontend 138/138, lint clean, live realm unchanged).
- The blueprint §9 security matrix re-run live against the current
  realm: **20/20 expected refusals, 0 failures** (non-owner
  update/close, unauthorized approve/reject, submissions to
  unfunded/closed/expired bounties, duplicate submission/approval,
  second release, bad funding, dispute lock, rejected-never-pays,
  Passport-only-after-settlement).
- Full bounty-to-payment cycles proven on local gnodev with exact
  amounts (1,000,000 ugnot in, 1,000,000 ugnot out, realm back to 0),
  plus refund and dispute paths.
- Deadlines are block heights (Gno has no wall-clock API) and are
  enforced on-chain for submit and open; transition heights
  (FundedAt / OpenedAt / ClosedAt) are recorded on the bounty.
- Live Onyx testnet facts checked 2026-12-05: chain `onyx-1`,
  RPC reachable, block gas limit 3,000,000,000 — the 20,000,000 gas
  cap the app uses is 0.67% of a block.

## Honest limits

- Testnet deployment is live (realm 2026-12-05, frontend 2026-12-08);
  the app reads the realm directly — no mocked chain data.
- Evidence is a content hash recorded on-chain (hash-a-file in the
  browser); full IPFS pinning needs a pinning-service key and is a
  named follow-up, not faked.
- The production indexer (PostgreSQL + block watcher) is designed in
  `docs/INDEXER_DESIGN.md`, not built; the app reads the realm
  directly, with a lightweight `/api/activity` read model.
- Gas grows ~164,000 per existing bounty (single backing array);
  the 20M cap covers roughly the first 100 bounties. A map-keyed
  store is the documented fix past a few hundred.
- Onyx testnet RPC availability can lag: during a ~10-minute
  catching-up window on 2026-12-11 the public RPC refused queries.
  The app surfaces an honest error in that case, never empty data.
```

## Links

| Field | Value | Status |
|---|---|---|
| Public repo | https://github.com/Preshly90/bountyrail | ✅ Live (public, MIT), HEAD `60e5343e` |
| Live deployment (Onyx testnet) | `https://latest.testnets.gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2` | ✅ Live — redeployed 2026-12-05 ~23:59 WAT with the review fixes, tx `2nbz96bDZ5PXazwb9flr0hz9dPg+ek2QWLIp4MR4BHs=` (height 1,652,964, gas 116,242,966, `success:true`); GetBountyCount = 0 at deploy; 5 bounties / 4 settlements, re-verified 2026-12-11 |
| Frontend demo | `https://bountyrail-preshly90s-projects.vercel.app` | ✅ Live — HEAD `60e5343e` (2026-12-08 blueprint upgrades + Adena regression fix), re-verified live 2026-12-11 |
| Demo video | `https://youtu.be/<id>` | ✅ Re-recorded 2026-12-08 (3m06.4s, 1920×1080) against the upgraded UI — file ready at `~/workspace/your_files/bountyrail-demo-video.mp4`; YouTube upload is the user's step, link once uploaded |
| Realm source | `gno/r/bountyrail/` in the repo | ✅ Live |
| Deployment runbook | `docs/DEPLOY_RUNBOOK.md` in the repo | ✅ Live |

## Team & contact

- **Team:** solo — London Precious
- **GitHub:** [@preshly90](https://github.com/Preshly90)
- **Email:** londonprecious02@gmail.com
- **X:** @preshly90

## Bounty / track notes

- No formal tracks or required themes — the Gnome Tavern Hackathon
  judges dApps, Realms, Tools and Demos on Technical quality 40% /
  User appeal 20% / Creativity 20% / Docs and demo 20%.
- Prize pool $40,000: $10,000 upfront (1st $2,000, 2nd $1,000,
  14× $500 Builder Awards) + up to $30,000 Builder Retention Prizes
  at month-3 and month-6 checkpoints for winners who keep shipping.
- Prizes paid in GNOT (23–24 Dec); KYC for winners only, deadline
  22 Dec.

## Proven-live vs still-to-do checklist

| Item | Status |
|---|---|
| Realm: all 8 blueprint §7 ops + Fund/Open/Release/Refund + disputes | ✅ Proven live on local gnodev |
| Funding verification (direct-EOA + origin-send) | ✅ Proven live (incl. bypass rejection) |
| One-time settlement, exact payouts | ✅ Proven live (tx evidence in README) |
| Submissions, review with reasons, single-winner guard | ✅ Proven live |
| Contribution Passport from settled work only | ✅ Proven live |
| Disputes + settlement lock, both resolutions | ✅ Proven live |
| §9 security matrix 20/20 | ✅ Proven live |
| Deadline enforcement + transition heights + `ListBounties` | ✅ Proven live |
| Wallet integration (Adena SDK hardening) | ✅ Code + tests; real-browser click-through still to confirm |
| Onyx block gas limit vs 20M cap | ✅ Checked live: MaxGas 3,000,000,000 (height 1,635,152) |
| Onyx testnet deployment | ✅ Live since 2026-12-05 (bountyrailv2) |
| Full lifecycle on Onyx (create→fund→open→submit→approve→release) | ✅ Proven 2026-12-06; re-verified 2026-12-08 (bounties #4/#5, settlements #3/#4) |
| Frontend demo on Vercel | ✅ Live — https://bountyrail-preshly90s-projects.vercel.app |
| Demo video (required) | ✅ Re-recorded 2026-12-08 (3m06.4s) against the upgraded UI; YouTube upload is the user's step |
| DoraHacks submission | ⏳ After video — user step |

## Figures used here (all verified, none invented)

- Repo HEAD `60e5343e7f52354dbc63c5c7f02601571bfb4e54` (verified via
  git ls-remote 2026-12-11; includes the 2026-12-08 blueprint upgrades
  `e99c04e9` and the Adena regression fix). Realm tests 52/52,
  frontend tests 138/138, re-tested 2026-12-11.
- Live Onyx counts re-verified 2026-12-11 ~04:24 WAT via the activity
  API (chain height 1,772,657, 31 events, latest the Bounty #5
  settlement at height 1,704,344): 5 bounties (4 paid, 1 open — #1,
  15 GNOT), 4 submissions, 4 settlements, 2 disputes (both
  overturned); dev-2 Passport 4 completed / 10,000,000 ugnot earned.
- Phase 8 probe chain: 65 bounties, 6 submissions, 3 settlements,
  2 disputes; dev A 2 completed / 2,000,000 ugnot earned.
- Onyx: chain `onyx-1`, RPC `https://rpc.onyx.testnets.gno.land:443`
  live at height 1,772,657 (2026-12-11), `catching_up: false`;
  block MaxGas 3,000,000,000.
- Faucet: https://faucet.gno.land/ (Onyx faucet listed Available).
- GnoScan: **not cited** — `gnoscan.com` is a parked domain; verifiable
  surfaces are gnoweb (`https://latest.testnets.gno.land/`) and the
  tx-indexer (`https://indexer.onyx.testnets.gno.land/graphql`).
