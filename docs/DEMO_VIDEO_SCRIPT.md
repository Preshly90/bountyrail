# BountyRail — demo video script + shot list

Status: **script ready, not yet recorded.** Recording needs the Onyx
deployment (`docs/DEPLOY_RUNBOOK.md`) plus the full lifecycle passing
on testnet. Do not record against local gnodev and present it as
testnet — the video must show the real deployed realm.

Target length: **~3 minutes** (aim 2:50–3:15). Format: 1920×1080
screen recording with narration, no facecam needed. The demo video is
**required** for the DoraHacks submission.

## Recording prerequisites (all must be true before recording)

- [ ] Realm deployed to Onyx at `gno.land/r/<g1>/bountyrail`
      (deploy tx recorded).
- [ ] Frontend demo live on Vercel, pointed at the deployed realm.
- [ ] Three Adena wallets ready, each funded with testnet GNOT from
      the faucet: **owner/reviewer**, **developer A**, **developer B**.
      (GNOT is testnet-only and has no monetary value — say so on
      screen in the intro.)
- [ ] A fresh bounty planned for the video: title, criteria, 1 GNOT
      budget, deadline comfortably in the future (block height, not a
      date — the UI shows the estimated date next to it).
- [ ] Evidence file ready for the developer's submission (any small
      file — its SHA-256 is computed in the browser; the file itself
      is not uploaded).
- [ ] Browser zoomed to a readable level, notifications off, tabs
      closed except the demo.

## Segments

### 1. Intro — 0:00–0:15 (15s)

**On screen:** landing page, live at the Vercel URL.
**Narration:**

> "BountyRail is a contribution marketplace on Gno.land. Projects post
> funded bounties, developers submit verifiable work, a reviewer
> approves it, and the reward is released from escrow — on chain, with
> no one able to move the money by hand. Everything you'll see is a
> real transaction on the Onyx testnet."

**Shot:** slow scroll of the landing page, featured bounties visible.

### 2. Owner creates a bounty — 0:15–0:50 (35s)

**On screen:** connect Adena as the owner → `/bounties/new` → fill
title, description, acceptance criteria, budget 1 GNOT, deadline →
submit → land on the new bounty page, status `draft`.
**Narration:**

> "As the project owner, I connect my Adena wallet and create a
> bounty: clear acceptance criteria, a one-GNOT budget, and a deadline
> in block heights. The bounty is created on the realm — this is a real
> on-chain record, not a database row."

**Shot:** show the create tx confirmation and the bounty page with
the tx link visible.

### 3. Owner funds it — 0:50–1:20 (30s)

**On screen:** Fund button → confirm dialog showing the exact budget
→ approve in Adena → bounty status `funded`; escrow panel shows
1,000,000 ugnot held.
**Narration:**

> "Funding is verified, not claimed. The exact budget is sent with the
> call, and the realm checks the coins actually arrived before it
> opens the bounty. Underpay, overpay, or send the wrong token, and
> the call is refused. Then I open the bounty for submissions."

**Shot:** the fund tx, the escrow dashboard showing the held amount,
then the Open action.

### 4. Developer submits — 1:20–1:50 (30s)

**On screen:** switch to developer A's wallet → find the bounty on
`/bounties` → open it → submit form → pick the evidence file (SHA-256
fills in as `sha256:<hex>`) → submit → submission appears, status
`pending`.
**Narration:**

> "A developer finds the bounty, does the work, and submits it with
> an evidence hash. The file itself stays with them — only the hash
> goes on chain, so anyone can verify the work matches the claim."

**Shot:** the hash-a-file control filling in, the submission listed
under "Submissions & decisions".

### 5. Reviewer approves — 1:50–2:10 (20s)

**On screen:** review page as the reviewer → evidence shown → approve
with a reason → submission `approved`.
**Narration:**

> "The authorized reviewer inspects the evidence and approves it with
> a reason, recorded on the submission. Only the configured reviewer
> can do this — anyone else gets refused."

**Shot:** the approve form, the reason visible on the submission.

### 6. Release — exactly once — 2:10–2:35 (25s)

**On screen:** Release reward button → approve → settlement shown:
developer +1,000,000 ugnot, realm balance back to zero, bounty
`paid`. Then attempt a second release and show the refusal.
**Narration:**

> "Release pays the developer exactly once — one million micro-GNOT
> in, one million out, and the escrow is empty. A second release for
> the same work is refused. The money can only ever go to the approved
> developer."

**Shot:** the settlement record and the failed double-release (show
the error, don't cut it — it's the proof).

### 7. Passport updates — 2:35–2:50 (15s)

**On screen:** `/passport/<developer A>` — 1 completed, 1,000,000
earned, the completed-work entry with bounty link, amount, reviewer
and approval reason.
**Narration:**

> "And the Contribution Passport updates — in the same transaction as
> the payment. Reputation here is earned only from settled work. It
> can't be bought, and it can't be self-reported."

**Shot:** the Passport page, integrity check visible.

### 8. Dispute lock — 2:50–3:05 (15s)

**On screen:** a second bounty where developer B's submission was
rejected → B opens a dispute → banner shows the lock → attempt a
release while disputed and show the refusal → owner upholds the
rejection.
**Narration:**

> "If a developer disagrees with a rejection, they can dispute it —
> and while the dispute is open, nothing can be paid. The owner
> resolves it, and the decision is final."

**Shot:** the dispute form, the lock banner, the refused release,
the resolution. (If time runs short, this segment may be cut — the
core lifecycle in segments 2–7 is the requirement.)

### 9. Close — 3:05–3:15 (10s)

**On screen:** landing page, repo link visible.
**Narration:**

> "BountyRail — proof of work, proof of contribution, fair rewards.
> The code is public, the realm is on the Onyx testnet, and every
> transaction in this video is verifiable."

**Shot:** end card with repo URL and realm path.

## Honesty rules for the recording

- Show real transactions only. If a step fails on camera, keep it in
  (or re-record the segment) — never cut in a fake success.
- Do not present local gnodev state as testnet. Every screen must be
  the deployed Onyx realm and the Vercel demo.
- Say on screen or in narration that GNOT is testnet-only with no
  monetary value.
- Tx hashes shown on screen must be the real ones from the recording
  session — record them in `docs/SUBMISSION.md` afterwards.
- Keep the dispute segment only if it fits; the required story is
  segments 2–7 (create → fund → submit → approve → release →
  Passport).

## After recording

- [ ] Upload to YouTube (unlisted is fine for submission).
- [ ] Put the link in `docs/SUBMISSION.md` and the README.
- [ ] Cross-check every figure the narration states against the
      README (test counts, gas cap, amounts) — the video, the pack
      and the repo must agree.
