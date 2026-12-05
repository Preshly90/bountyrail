# BountyRail — Onyx testnet deployment runbook

Status: **ready to run, not yet run.** The realm is proven on local
gnodev (Phases 1–8) and is **not deployed to Onyx**. This runbook is the
mechanical checklist for the deployer — follow it top to bottom, record
every tx hash, and stop at the first step that fails instead of
improvising past it.

Toolchain: `gno` / `gnokey` / `gnodev` **v1.8.1** (in `~/.gno/bin`,
`GNOROOT=$HOME/.gno/gno`). Network: Onyx testnet, chain ID `onyx-1`,
RPC `https://rpc.onyx.testnets.gno.land:443`.

## 0. Prerequisites (check off before starting)

- [ ] Deployer's Adena wallet address (`g1…`) — **the blocker**. The
      realm deploys under `gno.land/r/<g1-address>/bountyrail`.
- [ ] The same address imported into `gnokey` (keybase) under a key
      name, e.g. `deployer`. Never paste a seed or private key into
      chat, a file, or a log — import it with `gnokey add` /
      `gnokey import` on the deployer's own machine.
- [ ] Faucet GNOT claimed for that address:
      https://faucet.gno.land/ — paste the `g1…` address, pick Onyx,
      rate-limited per address. Record how much was received.
- [ ] `gnokey query account <g1-address> --remote https://rpc.onyx.testnets.gno.land:443`
      shows a balance comfortably above ~1 GNOT (deployment storage
      deposit + gas fees; exact deposit is shown by the `--simulate only`
      dry run in step 3).

## 1. Confirm Onyx is live and the 20M gas cap fits

```bash
curl -s --max-time 20 "https://rpc.onyx.testnets.gno.land:443/status" \
  | python3 -c "import json,sys; r=json.load(sys.stdin)['result']; \
    print(r['node_info']['network'], r['sync_info']['latest_block_height'], \
    r['sync_info']['catching_up'])"
# Expect: onyx-1  <height>  False

curl -s --max-time 20 "https://rpc.onyx.testnets.gno.land:443/consensus_params" \
  | python3 -c "import json,sys; print(json.load(sys.stdin)['result']['consensus_params']['Block']['MaxGas'])"
# Checked live 2026-12-05 at height 1,635,152: MaxGas = 3,000,000,000.
# The app's 20,000,000 gasWanted is 0.67% of a block — the Phase 8 open
# question is RESOLVED. If this number ever comes back below 20,000,000,
# STOP: the gas cap must be re-thought before deploying.
```

## 2. Dry-run the deployment (no broadcast)

From the repo root, with the deployer's `g1` address substituted:

```bash
export PATH="$HOME/.gno/bin:$PATH" GNOROOT="$HOME/.gno/gno"
gnokey maketx addpkg <key-name> \
  --pkgdir gno/r/bountyrail \
  --pkgpath gno.land/r/<g1-address>/bountyrail \
  --remote https://rpc.onyx.testnets.gno.land:443 \
  --chainid onyx-1 \
  --gas-wanted 20000000 \
  --gas-fee 20000ugnot \
  --simulate only
```

- [ ] Simulation succeeds. Record the simulated gas used and the
      storage deposit it reports. The deployer's balance (step 0) must
      cover deposit + fee with margin.
- [ ] If simulation fails, do not broadcast. Read the error, fix the
      cause (usually: wrong `--pkgpath`, stale realm code, or
      insufficient balance), and re-run the dry run.

## 3. Deploy (broadcast)

Same command with `--broadcast` (the default) instead of
`--simulate only`:

```bash
gnokey maketx addpkg <key-name> \
  --pkgdir gno/r/bountyrail \
  --pkgpath gno.land/r/<g1-address>/bountyrail \
  --remote https://rpc.onyx.testnets.gno.land:443 \
  --chainid onyx-1 \
  --gas-wanted 20000000 \
  --gas-fee 20000ugnot
```

- [ ] Record the deploy tx hash, block height, and gas used.
- [ ] Confirm the tx committed (`err` null) — check via the RPC:
      `curl "https://rpc.onyx.testnets.gno.land:443/tx?hash=0x<HEX>"`
      (tx hash as uppercase hex, no `0x` prefix in the raw hash).

## 4. Verify the deployment

- [ ] gnoweb loads the realm:
      `https://latest.testnets.gno.land/r/<g1-address>/bountyrail`
      (renders counts; no user strings in output by design).
- [ ] Realm reads work from the public RPC — run the frontend's own
      verifier against Onyx:
      ```bash
      cd frontend
      NEXT_PUBLIC_GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443 \
      NEXT_PUBLIC_GNO_CHAIN_ID=onyx-1 \
      NEXT_PUBLIC_REALM_PATH=gno.land/r/<g1-address>/bountyrail \
      npx tsx scripts/verify-phase8.ts
      ```
      Expect: `GetBountyCount` returns 0, no `RealmNotDeployedError`.
      (The `--expect-missing` path must now FAIL — the realm exists.)
- [ ] Record the deployed realm path, deploy tx hash, and height in
      `README.md` and `docs/SUBMISSION.md`.

## 5. Full lifecycle on Onyx (the deployment is not "done" until this passes)

Use the Adena wallet in a real browser (the click-through the sandbox
cannot test) plus `gnokey` as a cross-check. Use **1 GNOT** budgets so
a mistake is cheap. Record every tx hash.

1. [ ] Create a bounty (owner, Adena) → bounty #1 exists, status `draft`.
2. [ ] Fund exactly 1,000,000 ugnot (owner, `-send`) → status `funded`,
       realm balance exactly 1,000,000 ugnot.
3. [ ] Open (owner) → status `open`.
4. [ ] Submit with an evidence hash (developer wallet, `sha256:<hex>`)
       → submission #1, status `pending`.
5. [ ] Approve with a reason (reviewer) → status `approved`.
6. [ ] Release (any caller) → settlement #1, developer +1,000,000
       ugnot exactly, realm balance back to 0, bounty `paid`.
7. [ ] Double-release refused (expected refusal — record it).
8. [ ] Passport for the developer shows 1 completed / 1,000,000 earned.

If any step fails, stop, record the exact error and height, and do not
proceed to the frontend deploy until the lifecycle passes.

## 6. Frontend demo on Vercel

```bash
# Env vars for the production deployment (Vercel → Settings → Environment Variables):
NEXT_PUBLIC_GNO_RPC_URL=https://rpc.onyx.testnets.gno.land:443
NEXT_PUBLIC_GNO_CHAIN_ID=onyx-1
NEXT_PUBLIC_REALM_PATH=gno.land/r/<g1-address>/bountyrail
NEXT_PUBLIC_GNOWEB_URL=https://latest.testnets.gno.land
```

- [ ] Deploy from `frontend/` (Vercel, framework preset Next.js).
- [ ] Smoke-test the live URL: `/` → 200, `/bounties` lists bounty #1
      from the deployed realm (not the local path), `/passport/<dev>`
      shows the settlement, `/activity` shows the dated events.
- [ ] Record the live demo URL in `README.md` and `docs/SUBMISSION.md`.

## 7. Close out

- [ ] Update `docs/SUBMISSION.md`: fill in the live deployment link,
      frontend demo URL, and demo video link; flip the checklist items
      from ⏳ to ✅ with the tx evidence.
- [ ] Update `README.md` status line: Phase 9 — deployed to Onyx,
      with realm path + deploy tx hash + height.
- [ ] Record the lifecycle tx hashes in the README (same style as the
      Phase 3/4/8 probe evidence).
- [ ] Demo video: record per `docs/DEMO_VIDEO_SCRIPT.md` against the
      deployed realm, upload, and link it in the submission.

## What NOT to do

- Do not deploy from the local gnodev probe chain state — Onyx is a
  fresh deploy (bounty numbering restarts at #1).
- Do not create a wallet for the user, claim faucet funds for them, or
  paste any seed/private key anywhere. The deployer does their own
  key import and faucet claim.
- Do not cite a GnoScan URL — `gnoscan.com` is a parked domain.
  Verifiable surfaces are gnoweb and the tx-indexer
  (`https://indexer.onyx.testnets.gno.land/graphql`).
- Do not lower the 20M gas cap to "fit" a failure — if a 20M-wanted tx
  is refused on Onyx, record the exact error; the cap exists because
  measured gas grows ~164,000 per existing bounty.
