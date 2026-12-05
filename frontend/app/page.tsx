import Link from "next/link";
import PhaseNotice from "./components/PhaseNotice";

const STEPS = [
  {
    n: "1",
    title: "Fund a task",
    body: "A project owner publishes a bounty with a budget, deadline and clear acceptance criteria — and funds it on-chain.",
  },
  {
    n: "2",
    title: "Submit verifiable work",
    body: "Developers submit work with an evidence reference or content hash recorded on the realm.",
  },
  {
    n: "3",
    title: "Reviewer approves",
    body: "An authorized reviewer approves or rejects with a reason. Only approval unlocks payment.",
  },
  {
    n: "4",
    title: "Paid exactly once",
    body: "Escrow releases the reward a single time, and the completed contribution lands in the developer's Passport.",
  },
];

export default function Home() {
  return (
    <div className="flex flex-col gap-10">
      <section className="pt-6">
        <p className="text-sm font-semibold uppercase tracking-widest text-emerald-400">
          Gno.land · Onyx testnet
        </p>
        <h1 className="mt-3 max-w-3xl text-4xl font-bold leading-tight tracking-tight sm:text-5xl">
          Proof of Work. Proof of Contribution. Fair Rewards.
        </h1>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-zinc-400">
          BountyRail is a decentralized contribution marketplace. Projects
          publish funded tasks, developers submit verifiable work, reviewers
          approve it, and rewards are released transparently — with every
          completed contribution building a portable, verifiable record.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href="/bounties"
            className="rounded-lg bg-emerald-500 px-5 py-2.5 font-medium text-emerald-950 hover:bg-emerald-400"
          >
            Browse bounties
          </Link>
          <Link
            href="/bounties/new"
            className="rounded-lg border border-zinc-700 px-5 py-2.5 font-medium text-zinc-100 hover:bg-zinc-800"
          >
            Create a bounty
          </Link>
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-semibold">How it works</h2>
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((s) => (
            <div
              key={s.n}
              className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-5"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-500/15 font-bold text-emerald-400">
                {s.n}
              </div>
              <h3 className="mt-3 font-semibold">{s.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                {s.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-2xl font-semibold">Featured bounties</h2>
        <p className="mt-2 text-sm text-zinc-400">
          Live bounties from the Gno realm will appear here once the
          marketplace connects in Phase 2.
        </p>
        <div className="mt-4 rounded-xl border border-dashed border-zinc-700 p-8 text-center text-zinc-500">
          No bounties on-chain yet — the realm is being built. Check back
          after the Phase 2 connection, or{" "}
          <Link href="/bounties" className="text-emerald-400 underline">
            preview the marketplace layout
          </Link>
          .
        </div>
      </section>

      <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-6">
        <h2 className="text-xl font-semibold">The Contribution Passport</h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-zinc-400">
          Reputation earned only through accepted, settled work — never bought,
          transferred or self-reported. Owners see completed bounties, rewards
          earned, who verified the work, evidence links and dispute history,
          all backed by the realm.
        </p>
        <Link
          href="/passport/g1example"
          className="mt-4 inline-block text-sm font-medium text-emerald-400 underline"
        >
          See a Passport preview →
        </Link>
      </section>

      <PhaseNotice />
    </div>
  );
}
