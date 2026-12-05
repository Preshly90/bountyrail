// Regression tests for the activity API cache (app/api/activity/route.ts).
// The cache must hold the COMPLETE event set and slice per request: a
// request for 50 events must not leak its limit into a later request for
// 100 (or vice versa) inside the 15s cache window. The RPC is stubbed at
// the ABCI layer with the real 65-bounty ListBounties fixture, so the
// feed has more than 50 events and the limit actually matters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GET } from "../../app/api/activity/route";

const fixtures = join(
  dirname(fileURLToPath(import.meta.url)),
  "__fixtures__",
);

function int64N(n: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigInt64LE(BigInt(n));
  return buf.toString("base64");
}

function countResult(n: number): unknown {
  return {
    results: [
      { T: { "@type": "/gno.PrimitiveType", value: "32" }, N: int64N(n) },
    ],
  };
}

function installMockRpc(): () => void {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: unknown) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith("/status")) {
      return { ok: false, status: 500, json: async () => ({}) } as unknown as Response;
    }
    const dataHex = (url.searchParams.get("data") ?? "").replace(/^0x/, "");
    const decoded = Buffer.from(dataHex, "hex").toString("utf8");
    let out: unknown;
    if (decoded.includes("GetBountyCount()")) out = countResult(65);
    else if (decoded.includes("ListBounties(0,100)"))
      out = JSON.parse(
        readFileSync(join(fixtures, "qeval-listbounties.json"), "utf8"),
      );
    else if (decoded.includes("GetSubmissionCount()")) out = countResult(0);
    else if (decoded.includes("GetSettlementCount()")) out = countResult(0);
    else if (decoded.includes("GetDisputeCount()")) out = countResult(0);
    else throw new Error(`unexpected rpc call: ${decoded}`);
    const b64 = Buffer.from(JSON.stringify(out)).toString("base64");
    return {
      ok: true,
      json: async () => ({
        result: { response: { ResponseBase: { Data: b64 } } },
      }),
    } as unknown as Response;
  }) as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

async function getActivity(limit: number): Promise<{
  total: number;
  events: unknown[];
  cached: boolean;
}> {
  const res = await GET(
    new Request(`http://localhost/api/activity?limit=${limit}`),
  );
  assert.equal(res.status, 200);
  return (await res.json()) as {
    total: number;
    events: unknown[];
    cached: boolean;
  };
}

test("activity cache respects each request's own limit (50 then 100 then 50)", async () => {
  const restore = installMockRpc();
  try {
    const first = await getActivity(50);
    assert.ok(first.total > 50, `expected >50 events, got ${first.total}`);
    assert.equal(first.events.length, 50);
    assert.equal(first.cached, false);

    const second = await getActivity(100);
    assert.equal(second.total, first.total);
    assert.equal(second.events.length, Math.min(100, first.total));
    assert.equal(second.cached, true);

    const third = await getActivity(50);
    assert.equal(third.total, first.total);
    assert.equal(third.events.length, 50);
    assert.equal(third.cached, true);
  } finally {
    restore();
  }
});
