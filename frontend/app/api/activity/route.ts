// Activity feed API — the read-model half of Phase 7's indexer.
//
// GET /api/activity aggregates fresh realm reads (bounties, submissions,
// settlements, disputes) into a dated feed via src/lib/activity. It is a
// cache over the realm, not an authority: it stores no state of its own,
// and every response is rebuilt from chain reads. A production indexer
// (PostgreSQL + block watcher, named follow-up in the README) would add
// transition heights and full-text search; this route is the smallest
// honest form that keeps the realm authoritative.
//
// GET route handlers are dynamic by default in Next 16, so no segment
// config is needed. The 15s in-memory cache is per server instance only
// and exists to keep a burst of page loads from hammering the RPC.
import { NextResponse } from "next/server";
import { buildActivity } from "../../../src/lib/activity";
import {
  RealmNotDeployedError,
  getChainInfo,
  listBounties,
  listDisputes,
  listSettlements,
  listSubmissions,
} from "../../../src/lib/gno";

const CACHE_TTL_MS = 15_000;

let cached: { at: number; payload: unknown } | null = null;

export async function GET(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(
    Math.max(Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 1),
    200,
  );

  const now = Date.now();
  if (cached && now - cached.at < CACHE_TTL_MS) {
    return NextResponse.json({ ...(cached.payload as object), cached: true });
  }

  try {
    const [bounties, submissions, settlements, disputes, chain] =
      await Promise.all([
        listBounties(),
        listSubmissions(),
        listSettlements(),
        listDisputes(),
        getChainInfo().catch(() => null),
      ]);
    const events = buildActivity(bounties, submissions, settlements, disputes);
    const payload = {
      generatedAt: new Date(now).toISOString(),
      chainHeight: chain?.height ?? null,
      total: events.length,
      events: events.slice(0, limit),
      cached: false,
    };
    cached = { at: now, payload };
    return NextResponse.json(payload);
  } catch (err) {
    if (err instanceof RealmNotDeployedError) {
      return NextResponse.json(
        { error: "BountyRail realm is not deployed on the connected chain." },
        { status: 503 },
      );
    }
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Could not read the realm.",
      },
      { status: 502 },
    );
  }
}
