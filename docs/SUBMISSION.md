# BountyRail — DoraHacks submission draft (Gnome Tavern Hackathon)

Status: **DRAFT — prepared 2026-12-05, not yet submitted.** The realm is
proven live on local gnodev (Phases 1–8) and **DEPLOYED to Onyx testnet
2026-12-05 ~22:26 WAT** — `gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2`,
redeployed 2026-12-05 ~23:59 WAT with the post-deploy review fixes, tx
`2nbz96bDZ5PXazwb9flr0hz9dPg+ek2QWLIp4MR4BHs=` (height 1,652,964,
gas used 116,242,966, `success:true`). The links marked ⏳ below are
placeholders to fill in once the remaining steps land; nothing here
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

- Gno realm tests **43/43**, frontend tests **48/48**, TypeScript and
  lint clean, production build passes (13 routes).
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

- Testnet deployment is in progress (see links); until then the app
  shows an honest "not deployed yet" notice — no mocked chain data.
- Evidence is a content hash recorded on-chain (hash-a-file in the
  browser); full IPFS pinning needs a pinning-service key and is a
  named follow-up, not faked.
- The production indexer (PostgreSQL + block watcher) is designed in
  `docs/INDEXER_DESIGN.md`, not built; the app reads the realm
  directly, with a lightweight `/api/activity` read model.
- Gas grows ~164,000 per existing bounty (single backing array);
  the 20M cap covers roughly the first 100 bounties. A map-keyed
  store is the documented fix past a few hundred.
```

## Links

| Field | Value | Status |
|---|---|---|
| Public repo | https://github.com/Preshly90/bountyrail | ✅ Live (public, MIT), HEAD `e21638ec` |
| Live deployment (Onyx testnet) | `https://latest.testnets.gno.land/r/g1atj4xx3l7snwlhvqkmlclk0ua6vmsqxa0cd6n6/bountyrailv2` | ✅ Live — redeployed 2026-12-05 ~23:59 WAT with the review fixes, tx `2nbz96bDZ5PXazwb9flr0hz9dPg+ek2QWLIp4MR4BHs=` (height 1,652,964, gas 116,242,966, `success:true`); GetBountyCount = 0 at deploy |
| Frontend demo | `https://<vercel-app>.vercel.app` | ⏳ Pending — deploys after the realm (env: `NEXT_PUBLIC_REALM_PATH`) |
| Demo video | `https://youtu.be/<id>` | ⏳ Pending — script ready in `docs/DEMO_VIDEO_SCRIPT.md`, records after deployment |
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
| Onyx testnet deployment | ⏳ Blocked on deployer Adena wallet address |
| Full lifecycle on Onyx (create→fund→open→submit→approve→release) | ⏳ After deployment |
| Frontend demo on Vercel | ⏳ After deployment |
| Demo video (required) | ⏳ Script ready; records after deployment |
| DoraHacks submission | ⏳ After deployment + video |

## Figures used here (all verified, none invented)

- Repo HEAD `e21638ec8efa3b1b0d87771d84b9490a399bb21b` (Phase 8,
  2026-12-05). Realm tests 43/43, frontend tests 48/48.
- Phase 8 probe chain: 65 bounties, 6 submissions, 3 settlements,
  2 disputes; dev A 2 completed / 2,000,000 ugnot earned.
- Onyx: chain `onyx-1`, RPC `https://rpc.onyx.testnets.gno.land:443`
  live at height 1,635,151 (2026-12-05), `catching_up: false`;
  block MaxGas 3,000,000,000.
- Faucet: https://faucet.gno.land/ (Onyx faucet listed Available).
- GnoScan: **not cited** — `gnoscan.com` is a parked domain; verifiable
  surfaces are gnoweb (`https://latest.testnets.gno.land/`) and the
  tx-indexer (`https://indexer.onyx.testnets.gno.land/graphql`).
