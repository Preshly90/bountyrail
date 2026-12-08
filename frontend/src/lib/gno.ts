// Read client for the BountyRail realm: raw Tendermint RPC queries, no
// indexer, no mock data. The realm is the authority; this module only
// translates its on-chain representation into TypeScript values.
//
// How a realm value reaches the browser (verified against gnodev v1.8.1
// and the Gno source, gno.land/pkg/sdk/vm):
//   1. `vm/qeval_json` with data "<realmPath>.<expr>" returns
//      {"results":[...]} where each result is an Amino-encoded Gno
//      TypedValue. A primitive int arrives as {T:{value:"32"|"1024"},
//      N:"<base64 little-endian int64>"} — N is omitted when the value is 0.
//      A string arrives as {T:{value:"16"},V:{value:"..."}}.
//      A struct arrives as a RefValue {T:{ID:"...Bounty"},
//      V:{ObjectID:"<hash>:<n>",Hash:"..."}} — a reference, not the data.
//   2. `vm/qobject_json` with data "<ObjectID>" returns the struct's fields
//      in declaration order: {"value":{"@type":"/gno.StructValue",
//      "Fields":[...]}}.
// Field order follows the Bounty struct in gno/r/bountyrail/bountyrail.gno:
//   ID, Owner, Reviewer, Title, Description, Skills, Budget, Deadline,
//   Criteria, Status, FundedAmount, CreatedAt, FundedAt, OpenedAt,
//   ClosedAt (transition heights added in Phase 8; 0 = never happened).
import {
  GNOWEB_URL,
  GNO_CHAIN_ID,
  GNO_RPC_URL,
  REALM_PATH,
  UGNOT_PER_GNOT,
} from "./config";

export type BountyStatus =
  | "draft"
  | "funded"
  | "open"
  | "submitted"
  | "approved"
  | "paid"
  | "closed"
  | "disputed";

export interface Bounty {
  id: number;
  owner: string;
  reviewer: string;
  title: string;
  description: string;
  skills: string[];
  /** Budget in ugnot (1 GNOT = 1_000_000 ugnot). */
  budgetUgnot: number;
  /** Deadline as a block height (Gno has no wall-clock API). */
  deadlineHeight: number;
  criteria: string;
  status: BountyStatus;
  fundedUgnot: number;
  createdHeight: number;
  /** Block height the bounty was funded (0 = never). */
  fundedHeight: number;
  /** Block height the bounty was opened for submissions (0 = never). */
  openedHeight: number;
  /** Block height the bounty was closed or refunded (0 = never). */
  closedHeight: number;
}

/** The realm path is not deployed on the connected chain yet. */
export class RealmNotDeployedError extends Error {
  constructor(realmPath: string) {
    super(
      `Realm ${realmPath} is not deployed on this network yet. ` +
        `The bounty flows need the realm at ${realmPath} — ` +
        `see ${GNOWEB_URL.replace(/\/$/, "")}/r/bountyrail/bountyrail for the local dev realm.`,
    );
    this.name = "RealmNotDeployedError";
  }
}

/** A realm call failed on-chain (e.g. "bounty not found"). */
export class GnoQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GnoQueryError";
  }
}

// ---------------------------------------------------------------------------
// Encoding helpers (browser-safe: no Node Buffer)
// ---------------------------------------------------------------------------

function hexEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin =
    typeof atob === "function"
      ? atob(b64)
      : Buffer.from(b64, "base64").toString("binary");
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function base64ToUtf8(b64: string): string {
  const bytes = base64ToBytes(b64);
  return new TextDecoder().decode(bytes);
}

// ---------------------------------------------------------------------------
// Gno TypedValue parsing (shapes verified against live gnodev responses)
// ---------------------------------------------------------------------------

/** Amino-encoded Gno TypedValue as returned by vm/qeval_json / qobject_json. */
export interface GnoTypedValue {
  T?: { "@type"?: string; value?: string; ID?: string };
  V?: {
    "@type"?: string;
    value?: string;
    ObjectID?: string;
    Hash?: string;
    /** Inline struct fields — only on StructValue results. */
    Fields?: GnoTypedValue[];
    /** Slice elements — only on SliceValue results (ListBounties). */
    Base?: { List?: GnoTypedValue[] };
  };
  /** Base64 little-endian int64; absent when the value is 0. */
  N?: string;
}

/** Decode a Gno int/int64 TypedValue. Missing N means 0 (amino omits zeros). */
export function gnoIntValue(tv: GnoTypedValue): number {
  if (!tv.N) return 0;
  const bytes = base64ToBytes(tv.N);
  if (bytes.length !== 8) {
    throw new GnoQueryError(
      `unexpected int encoding: ${tv.N} (${bytes.length} bytes, expected 8)`,
    );
  }
  const v = new DataView(bytes.buffer).getBigInt64(0, true);
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new GnoQueryError(`int value ${v} exceeds JS safe integer range`);
  }
  return Number(v);
}

/** Decode a Gno string / address / status TypedValue. */
export function gnoStringValue(tv: GnoTypedValue): string {
  return tv.V?.value ?? "";
}

/** ObjectID of a RefValue result, e.g. "04819cac...:79". */
export function gnoObjectId(tv: GnoTypedValue): string {
  const id = tv.V?.ObjectID;
  if (!id) throw new GnoQueryError("expected a RefValue with an ObjectID");
  return id;
}

// ---------------------------------------------------------------------------
// Read resilience: bounded retries + typed outcomes
// ---------------------------------------------------------------------------

/**
 * The three outcomes of a realm read that may legitimately have nothing
 * to return (a missing settlement, a missing dispute). Callers must
 * handle all three: "ok" carries the value, "not-found" is the realm's
 * recognized absence (safe to render as none), and "unavailable" is a
 * transport/RPC/parse failure that must surface as an error — never as
 * an empty list or a missing record.
 */
export type ReadOutcome<T> =
  | { status: "ok"; value: T }
  | { status: "not-found" }
  | { status: "unavailable"; error: unknown };

/**
 * Run a read that may legitimately be absent. Only the predicate's
 * recognized not-found maps to "not-found"; every other failure becomes
 * "unavailable" so the caller can tell an outage from an absence.
 */
export async function readOptional<T>(
  fn: () => Promise<T>,
  isNotFound: (err: unknown) => boolean,
): Promise<ReadOutcome<T>> {
  try {
    return { status: "ok", value: await fn() };
  } catch (err) {
    if (isNotFound(err)) return { status: "not-found" };
    return { status: "unavailable", error: err };
  }
}

/**
 * True for errors that may clear on retry: transport/RPC failures.
 * Realm panics and recognized not-founds are final — retrying them
 * would only delay the same answer — as are malformed responses and
 * errors from any other layer.
 */
export function isTransientReadError(err: unknown): boolean {
  if (!(err instanceof GnoQueryError)) return false;
  const msg = err.message.toLowerCase();
  if (msg.includes("not found")) return false;
  if (msg.includes("unexpected")) return false;
  return (
    msg.includes("cannot reach") ||
    msg.includes("answered http") ||
    msg.includes("rpc error") ||
    msg.includes("no response") ||
    msg.includes("timed out") ||
    msg.includes("timeout") ||
    msg.includes("aborted") ||
    msg.includes("network") ||
    msg.includes("fetch failed") ||
    msg.includes("econnrefused") ||
    msg.includes("econnreset") ||
    msg.includes("socket hang up")
  );
}

export interface ReadRetryOptions {
  /** Total attempts including the first (default 3). */
  maxAttempts?: number;
  /** Delay before the first retry in ms; doubled after each attempt (default 300). */
  baseDelayMs?: number;
  /** Delay implementation — inject a no-op in tests to skip real waits. */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Run a read with bounded retries for transient RPC/network failures.
 * Realm panics, recognized not-founds and parse errors are rethrown
 * immediately — they are final, not flaky.
 */
export async function withReadRetry<T>(
  fn: () => Promise<T>,
  {
    maxAttempts = 3,
    baseDelayMs = 300,
    sleep = (ms: number) => new Promise((r) => setTimeout(r, ms)),
  }: ReadRetryOptions = {},
): Promise<T> {
  let attempt = 0;
  for (;;) {
    try {
      return await fn();
    } catch (err) {
      attempt += 1;
      if (attempt >= maxAttempts || !isTransientReadError(err)) throw err;
      await sleep(baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

/**
 * Stale-response guard for async page loads: each load takes an epoch
 * with `next()`; `isCurrent(epoch)` is true only for the latest load.
 * A load that started before a navigation or refresh must drop its
 * results instead of overwriting the newer load's state.
 */
export interface LoadEpoch {
  isCurrent(epoch: number): boolean;
  next(): number;
}

export function createLoadEpoch(): LoadEpoch {
  let current = 0;
  return {
    isCurrent: (epoch: number) => epoch === current,
    next: () => {
      current += 1;
      return current;
    },
  };
}

// ---------------------------------------------------------------------------
// Raw ABCI queries
// ---------------------------------------------------------------------------

const RPC_TIMEOUT_MS = 20_000;

interface AbciResponseBase {
  Error: { "@type": string } | null;
  Data: string;
  Log: string;
}

async function abciQuery(
  path: "vm/qeval_json" | "vm/qobject_json",
  data: string,
  rpcUrl: string = GNO_RPC_URL,
): Promise<AbciResponseBase> {
  // Reads are idempotent, so a transient transport failure is worth a
  // bounded retry round before the caller has to report an outage.
  return withReadRetry(() => abciQueryOnce(path, data, rpcUrl));
}

async function abciQueryOnce(
  path: "vm/qeval_json" | "vm/qobject_json",
  data: string,
  rpcUrl: string = GNO_RPC_URL,
): Promise<AbciResponseBase> {
  const url =
    `${rpcUrl.replace(/\/$/, "")}/abci_query` +
    `?path=${encodeURIComponent(`"${path}"`)}` +
    `&data=0x${hexEncode(data)}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(url, { signal: ctrl.signal });
  } catch (err) {
    throw new GnoQueryError(
      `cannot reach the Gno RPC at ${rpcUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) {
    throw new GnoQueryError(`Gno RPC answered HTTP ${res.status} for ${path}`);
  }
  const json = (await res.json()) as {
    result?: { response?: { ResponseBase?: AbciResponseBase } };
    error?: { message?: string };
  };
  if (json.error) {
    throw new GnoQueryError(`Gno RPC error: ${json.error.message ?? "unknown"}`);
  }
  const base = json.result?.response?.ResponseBase;
  if (!base) throw new GnoQueryError(`Gno RPC returned no response for ${path}`);
  if (base.Error) {
    const type = base.Error["@type"] ?? "";
    const log = base.Log ?? "";
    if (
      type === "/vm.InvalidPkgPathError" ||
      log.includes("package not found")
    ) {
      throw new RealmNotDeployedError(REALM_PATH);
    }
    // The Log carries the readable realm error, e.g. "bounty not found".
    const detail = extractRealmError(log) ?? type;
    throw new GnoQueryError(detail);
  }
  return base;
}

/** Pull the realm's own error text out of a Gno error log. */
export function extractRealmError(log: string): string | null {
  const m = log.match(/format:"([^"]+)"/);
  if (m) return m[1];
  const m2 = log.match(/--= Error =--\s*Data:\s*([^\n]+)/);
  if (m2) return m2[1].trim();
  return log.trim() || null;
}

async function qevalJSON(
  expression: string,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<GnoTypedValue[]> {
  const base = await abciQuery("vm/qeval_json", `${realmPath}.${expression}`, rpcUrl);
  const parsed = JSON.parse(base64ToUtf8(base.Data)) as {
    results?: GnoTypedValue[];
  };
  return parsed.results ?? [];
}

async function qobjectJSON(
  objectId: string,
  rpcUrl: string = GNO_RPC_URL,
): Promise<GnoTypedValue[]> {
  const base = await abciQuery("vm/qobject_json", objectId, rpcUrl);
  const parsed = JSON.parse(base64ToUtf8(base.Data)) as {
    value?: { Fields?: GnoTypedValue[] };
  };
  const fields = parsed.value?.Fields;
  if (!fields) throw new GnoQueryError(`object ${objectId} has no fields`);
  return fields;
}

// ---------------------------------------------------------------------------
// Realm reads
// ---------------------------------------------------------------------------

/** Parse a Bounty from qobject_json Fields (positional, struct order). */
export function parseBounty(fields: GnoTypedValue[]): Bounty {
  if (fields.length !== 15) {
    throw new GnoQueryError(
      `unexpected Bounty shape: ${fields.length} fields, expected 15`,
    );
  }
  const [
    id,
    owner,
    reviewer,
    title,
    description,
    skills,
    budget,
    deadline,
    criteria,
    status,
    funded,
    created,
    fundedAt,
    openedAt,
    closedAt,
  ] = fields;
  return {
    id: gnoIntValue(id),
    owner: gnoStringValue(owner),
    reviewer: gnoStringValue(reviewer),
    title: gnoStringValue(title),
    description: gnoStringValue(description),
    skills: gnoStringValue(skills)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    budgetUgnot: gnoIntValue(budget),
    deadlineHeight: gnoIntValue(deadline),
    criteria: gnoStringValue(criteria),
    status: gnoStringValue(status) as BountyStatus,
    fundedUgnot: gnoIntValue(funded),
    createdHeight: gnoIntValue(created),
    fundedHeight: gnoIntValue(fundedAt),
    openedHeight: gnoIntValue(openedAt),
    closedHeight: gnoIntValue(closedAt),
  };
}

/**
 * Parse the ListBounties qeval result: one SliceValue whose Base.List
 * holds inline StructValues (verified live against gnodev v1.8.1 — the
 * elements carry their Fields inline, so no qobject round-trip is
 * needed). A RefValue element is resolved via qobject as a fallback.
 */
export async function parseBountyList(
  result: GnoTypedValue,
  rpcUrl: string = GNO_RPC_URL,
): Promise<Bounty[]> {
  const list = result.V?.Base?.List;
  if (!list) {
    throw new GnoQueryError("ListBounties returned no slice elements");
  }
  const out: Bounty[] = [];
  for (const el of list) {
    if (el.V?.Fields) {
      out.push(parseBounty(el.V.Fields));
    } else if (el.V?.ObjectID) {
      out.push(parseBounty(await qobjectJSON(el.V.ObjectID, rpcUrl)));
    } else {
      throw new GnoQueryError("ListBounties element has neither Fields nor ObjectID");
    }
  }
  return out;
}

export async function getBountyCount(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<number> {
  const results = await qevalJSON("GetBountyCount()", rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetBountyCount returned ${results.length} results, expected 1`,
    );
  }
  return gnoIntValue(results[0]);
}

export async function getBounty(
  id: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Bounty> {
  const results = await qevalJSON(`GetBounty(${id})`, rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetBounty(${id}) returned ${results.length} results, expected 1`,
    );
  }
  const objectId = gnoObjectId(results[0]);
  const fields = await qobjectJSON(objectId, rpcUrl);
  return parseBounty(fields);
}

/**
 * All bounties, newest first. Reads are 1 + ceil(N/100) RPC calls
 * (count, then one ListBounties page per 100) — the Phase 8 realm
 * helper returns inline StructValues in a single qeval, replacing the
 * old 1 + 2N pattern (count, then qeval + qobject per bounty).
 */
export async function listBounties(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Bounty[]> {
  const count = await getBountyCount(rpcUrl, realmPath);
  if (count === 0) return [];
  const out: Bounty[] = [];
  for (let offset = 0; offset < count; offset += 100) {
    const results = await qevalJSON(
      `ListBounties(${offset},100)`,
      rpcUrl,
      realmPath,
    );
    if (results.length !== 1) {
      throw new GnoQueryError(
        `ListBounties returned ${results.length} results, expected 1`,
      );
    }
    const page = await parseBountyList(results[0], rpcUrl);
    out.push(...page);
    if (page.length < 100) break;
  }
  return out.sort((a, b) => b.id - a.id);
}

// ---------------------------------------------------------------------------
// Settlements + submissions (Phase 3 escrow accounting)
// ---------------------------------------------------------------------------

export interface Settlement {
  id: number;
  submissionId: number;
  bountyId: number;
  recipient: string;
  /** Amount released, in ugnot. */
  amountUgnot: number;
  /** Block height at release. */
  paidHeight: number;
}

/** Parse a Settlement from qobject_json Fields (positional, struct order):
 * ID, SubmissionID, BountyID, Recipient, Amount, PaidAt. */
export function parseSettlement(fields: GnoTypedValue[]): Settlement {
  if (fields.length !== 6) {
    throw new GnoQueryError(
      `unexpected Settlement shape: ${fields.length} fields, expected 6`,
    );
  }
  const [id, submissionId, bountyId, recipient, amount, paidAt] = fields;
  return {
    id: gnoIntValue(id),
    submissionId: gnoIntValue(submissionId),
    bountyId: gnoIntValue(bountyId),
    recipient: gnoStringValue(recipient),
    amountUgnot: gnoIntValue(amount),
    paidHeight: gnoIntValue(paidAt),
  };
}

export async function getSettlementCount(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<number> {
  const results = await qevalJSON("GetSettlementCount()", rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetSettlementCount returned ${results.length} results, expected 1`,
    );
  }
  return gnoIntValue(results[0]);
}

export async function getSettlement(
  submissionId: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Settlement> {
  const results = await qevalJSON(
    `GetSettlement(${submissionId})`,
    rpcUrl,
    realmPath,
  );
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetSettlement(${submissionId}) returned ${results.length} results, expected 1`,
    );
  }
  const objectId = gnoObjectId(results[0]);
  const fields = await qobjectJSON(objectId, rpcUrl);
  return parseSettlement(fields);
}

/**
 * True only for the realm's expected "no settlement for this submission"
 * response. GetSettlement panics with errSettlementNotFound ("settlement
 * not found") for a submission that has not been paid, and that panic
 * surfaces here as a GnoQueryError carrying the realm message. Every
 * other failure — timeout, RPC outage, malformed response, parse error —
 * is NOT a missing settlement and must not be swallowed as one.
 */
export function isSettlementNotFound(err: unknown): boolean {
  return (
    err instanceof GnoQueryError &&
    err.message.toLowerCase().includes("settlement not found")
  );
}

/**
 * The settlement for a submission, or null when the realm has not
 * recorded one yet — the normal approved-but-unpaid case. Only the
 * realm's recognized "settlement not found" maps to null; every other
 * failure (network, RPC, parse) propagates so callers never mistake an
 * outage for "not paid yet".
 */
export async function getSettlementOrNull(
  submissionId: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Settlement | null> {
  const outcome = await readOptional(
    () => getSettlement(submissionId, rpcUrl, realmPath),
    isSettlementNotFound,
  );
  if (outcome.status === "unavailable") throw outcome.error;
  return outcome.status === "ok" ? outcome.value : null;
}

/**
 * All recorded settlements, newest first. The realm keys settlements by
 * submission ID and panics for submissions with none, so this enumerates
 * submissions and keeps the ones that resolve — a missing settlement for
 * a submission is the normal unreleased case, not an error. Any other
 * failure (network, RPC, parse) is rethrown so a partial list is never
 * presented as complete.
 */
export async function listSettlements(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Settlement[]> {
  const count = await getSettlementCount(rpcUrl, realmPath);
  if (count === 0) return [];
  const subCount = await getSubmissionCount(rpcUrl, realmPath);
  const out: Settlement[] = [];
  for (let sid = 1; sid <= subCount; sid++) {
    const s = await getSettlement(sid, rpcUrl, realmPath).catch((err) => {
      if (isSettlementNotFound(err)) return null;
      throw err;
    });
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.id - a.id);
}

export type SubmissionStatus =
  | "pending"
  | "approved"
  | "rejected"
  | "disputed";

export interface Submission {
  id: number;
  bountyId: number;
  developer: string;
  evidenceHash: string;
  evidenceRef: string;
  status: SubmissionStatus;
  reason: string;
  createdHeight: number;
  decidedHeight: number;
}

/** Parse a Submission from qobject_json Fields (positional, struct order):
 * ID, BountyID, Developer, EvidenceHash, EvidenceRef, Status, Reason,
 * CreatedAt, DecidedAt. */
export function parseSubmission(fields: GnoTypedValue[]): Submission {
  if (fields.length !== 9) {
    throw new GnoQueryError(
      `unexpected Submission shape: ${fields.length} fields, expected 9`,
    );
  }
  const [
    id,
    bountyId,
    developer,
    evidenceHash,
    evidenceRef,
    status,
    reason,
    createdAt,
    decidedAt,
  ] = fields;
  return {
    id: gnoIntValue(id),
    bountyId: gnoIntValue(bountyId),
    developer: gnoStringValue(developer),
    evidenceHash: gnoStringValue(evidenceHash),
    evidenceRef: gnoStringValue(evidenceRef),
    status: gnoStringValue(status) as SubmissionStatus,
    reason: gnoStringValue(reason),
    createdHeight: gnoIntValue(createdAt),
    decidedHeight: gnoIntValue(decidedAt),
  };
}

export async function getSubmissionCount(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<number> {
  const results = await qevalJSON("GetSubmissionCount()", rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetSubmissionCount returned ${results.length} results, expected 1`,
    );
  }
  return gnoIntValue(results[0]);
}

export async function getSubmission(
  id: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Submission> {
  const results = await qevalJSON(`GetSubmission(${id})`, rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetSubmission(${id}) returned ${results.length} results, expected 1`,
    );
  }
  const objectId = gnoObjectId(results[0]);
  const fields = await qobjectJSON(objectId, rpcUrl);
  return parseSubmission(fields);
}

export async function listSubmissions(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Submission[]> {
  const count = await getSubmissionCount(rpcUrl, realmPath);
  if (count === 0) return [];
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  const out: Submission[] = [];
  for (let i = 0; i < ids.length; i += 5) {
    // IDs 1..count all exist (the realm appends sequentially), so a read
    // failure here is a real error — network, RPC or parse — not a
    // missing record. It rejects the whole list so the caller shows an
    // error instead of a silently incomplete history.
    const batch = await Promise.all(
      ids.slice(i, i + 5).map((id) => getSubmission(id, rpcUrl, realmPath)),
    );
    for (const s of batch) if (s) out.push(s);
  }
  return out.sort((a, b) => b.id - a.id);
}

/** Submissions for one bounty, newest first (filtered client-side). */
export async function listSubmissionsForBounty(
  bountyId: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Submission[]> {
  const all = await listSubmissions(rpcUrl, realmPath);
  return all.filter((s) => s.bountyId === bountyId);
}

// ---------------------------------------------------------------------------
// Disputes (Phase 6 challenge process)
// ---------------------------------------------------------------------------

export type DisputeStatus = "open" | "upheld" | "overturned";

export interface Dispute {
  id: number;
  submissionId: number;
  bountyId: number;
  /** The developer who opened the dispute (must own the submission). */
  disputer: string;
  /** Why the rejection is being challenged. */
  reason: string;
  status: DisputeStatus;
  /** The resolver's decision reason (empty while open). */
  resolution: string;
  /** The bounty's status before the dispute (restored on uphold). */
  prevBountyStatus: BountyStatus;
  openedHeight: number;
  /** 0 while open. */
  resolvedHeight: number;
}

/** Parse a Dispute from qobject_json Fields (positional, struct order):
 * ID, SubmissionID, BountyID, Disputer, Reason, Status, Resolution,
 * PrevBountyStatus, OpenedAt, ResolvedAt. */
export function parseDispute(fields: GnoTypedValue[]): Dispute {
  if (fields.length !== 10) {
    throw new GnoQueryError(
      `unexpected Dispute shape: ${fields.length} fields, expected 10`,
    );
  }
  const [
    id,
    submissionId,
    bountyId,
    disputer,
    reason,
    status,
    resolution,
    prevBountyStatus,
    openedAt,
    resolvedAt,
  ] = fields;
  return {
    id: gnoIntValue(id),
    submissionId: gnoIntValue(submissionId),
    bountyId: gnoIntValue(bountyId),
    disputer: gnoStringValue(disputer),
    reason: gnoStringValue(reason),
    status: gnoStringValue(status) as DisputeStatus,
    resolution: gnoStringValue(resolution),
    prevBountyStatus: gnoStringValue(prevBountyStatus) as BountyStatus,
    openedHeight: gnoIntValue(openedAt),
    resolvedHeight: gnoIntValue(resolvedAt),
  };
}

export async function getDisputeCount(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<number> {
  const results = await qevalJSON("GetDisputeCount()", rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetDisputeCount returned ${results.length} results, expected 1`,
    );
  }
  return gnoIntValue(results[0]);
}

export async function getDispute(
  id: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Dispute> {
  const results = await qevalJSON(`GetDispute(${id})`, rpcUrl, realmPath);
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetDispute(${id}) returned ${results.length} results, expected 1`,
    );
  }
  const objectId = gnoObjectId(results[0]);
  const fields = await qobjectJSON(objectId, rpcUrl);
  return parseDispute(fields);
}

/** All disputes, newest first. IDs 1..count all exist (the realm appends
 * sequentially), so a read failure is a real error, not a missing record,
 * and it rejects the whole list instead of silently dropping a dispute. */
export async function listDisputes(
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Dispute[]> {
  const count = await getDisputeCount(rpcUrl, realmPath);
  if (count === 0) return [];
  const ids = Array.from({ length: count }, (_, i) => i + 1);
  const out: Dispute[] = [];
  for (let i = 0; i < ids.length; i += 5) {
    const batch = await Promise.all(
      ids.slice(i, i + 5).map((id) => getDispute(id, rpcUrl, realmPath)),
    );
    for (const d of batch) if (d) out.push(d);
  }
  return out.sort((a, b) => b.id - a.id);
}

/**
 * True only for the realm's expected "no open dispute for this
 * submission" response. GetDisputeBySubmission panics with
 * errDisputeNotFound ("dispute not found") when none is open; every
 * other failure — timeout, RPC outage, malformed response, parse error —
 * is NOT a missing dispute and must not be swallowed as one.
 */
export function isDisputeNotFound(err: unknown): boolean {
  return (
    err instanceof GnoQueryError &&
    err.message.toLowerCase().includes("dispute not found")
  );
}

/**
 * The open dispute for a submission, or null when there is none. Only
 * the realm's recognized "dispute not found" maps to null — the normal
 * no-dispute case. A network/RPC/parse failure propagates so callers
 * never mistake an outage for "no dispute".
 */
export async function getDisputeBySubmission(
  submissionId: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Dispute | null> {
  const outcome = await readOptional(
    () =>
      qevalJSON(
        `GetDisputeBySubmission(${submissionId})`,
        rpcUrl,
        realmPath,
      ),
    isDisputeNotFound,
  );
  if (outcome.status === "not-found") return null;
  if (outcome.status === "unavailable") throw outcome.error;
  const results = outcome.value;
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetDisputeBySubmission(${submissionId}) returned ${results.length} results, expected 1`,
    );
  }
  const objectId = gnoObjectId(results[0]);
  const fields = await qobjectJSON(objectId, rpcUrl);
  return parseDispute(fields);
}

/** Disputes for one bounty, newest first (filtered client-side). */
export async function listDisputesForBounty(
  bountyId: number,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Dispute[]> {
  const all = await listDisputes(rpcUrl, realmPath);
  return all.filter((d) => d.bountyId === bountyId);
}

// ---------------------------------------------------------------------------
// Developer profile / Contribution Passport (Phase 5)
// ---------------------------------------------------------------------------

export interface DeveloperProfile {
  address: string;
  /** Bounties completed and settled. */
  completed: number;
  /** Total ugnot earned from settled bounties. */
  totalEarnedUgnot: number;
  /** Total submissions made (any status). */
  submissions: number;
}

/** Parse a DeveloperProfile from qobject_json Fields (positional, struct order):
 * Address, Completed, TotalEarned, Submissions. */
export function parseDeveloperProfile(fields: GnoTypedValue[]): DeveloperProfile {
  if (fields.length !== 4) {
    throw new GnoQueryError(
      `unexpected DeveloperProfile shape: ${fields.length} fields, expected 4`,
    );
  }
  const [address, completed, totalEarned, submissions] = fields;
  return {
    address: gnoStringValue(address),
    completed: gnoIntValue(completed),
    totalEarnedUgnot: gnoIntValue(totalEarned),
    submissions: gnoIntValue(submissions),
  };
}

/**
 * The realm's Contribution Passport record for an address. A zero record
 * is returned for addresses with no history.
 *
 * Two wire shapes (verified live against gnodev v1.8.1): a profile that
 * exists in realm state comes back as a RefValue (resolve via qobject);
 * a fresh zero record for an unknown address comes back as an inline
 * StructValue whose Fields ride along in the qeval result.
 */
export async function getDeveloperProfile(
  address: string,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<DeveloperProfile> {
  const results = await qevalJSON(
    `GetDeveloperProfile("${address}")`,
    rpcUrl,
    realmPath,
  );
  if (results.length !== 1) {
    throw new GnoQueryError(
      `GetDeveloperProfile(${address}) returned ${results.length} results, expected 1`,
    );
  }
  const v = results[0].V;
  if (v?.["@type"] === "/gno.RefValue") {
    const fields = await qobjectJSON(gnoObjectId(results[0]), rpcUrl);
    return parseDeveloperProfile(fields);
  }
  if (v?.["@type"] === "/gno.StructValue") {
    if (!v.Fields) {
      throw new GnoQueryError(
        `GetDeveloperProfile(${address}) returned an inline profile with no Fields`,
      );
    }
    return parseDeveloperProfile(v.Fields);
  }
  throw new GnoQueryError(
    `GetDeveloperProfile(${address}) returned an unexpected value shape: ${v?.["@type"] ?? "none"}`,
  );
}

/** Gno bech32 addresses are "g1" + 38 lowercase alphanumeric chars. */
export function isGnoAddress(address: string): boolean {
  return /^g1[0-9a-z]{38}$/.test(address);
}

/** One settled contribution, with the records that prove it. */
export interface PassportEntry {
  settlement: Settlement;
  /** The approved submission behind the payment (null if unreadable). */
  submission: Submission | null;
  /** The bounty that was completed (null if unreadable). */
  bounty: Bounty | null;
}

/** One dispute a developer opened, with the records that give it context. */
export interface PassportDispute {
  dispute: Dispute;
  /** The rejected submission that was challenged (null if unreadable). */
  submission: Submission | null;
  /** The bounty it was filed against (null if unreadable). */
  bounty: Bounty | null;
}

/** A developer's Contribution Passport: the settlement-derived record. */
export interface Passport {
  profile: DeveloperProfile;
  /** Settled contributions, newest first. Derived ONLY from settlements —
   * a rejected or merely approved-but-unpaid submission never appears. */
  entries: PassportEntry[];
  /** The developer's submissions currently in disputed status (live state). */
  disputedSubmissions: Submission[];
  /** The developer's dispute history, newest first — every dispute they
   * opened, resolved or still open, with its decision and outcome. */
  disputes: PassportDispute[];
}

/**
 * Join raw realm records into a Passport. Pure: the settlement list is
 * the only source of earned reputation — submissions and bounties only
 * enrich entries that already settled.
 */
export function buildPassport(
  profile: DeveloperProfile,
  settlements: Settlement[],
  submissions: Submission[],
  bounties: Bounty[],
  disputes: Dispute[] = [],
): Passport {
  const entries: PassportEntry[] = settlements
    .filter((s) => s.recipient === profile.address)
    .sort((a, b) => b.id - a.id)
    .map((settlement) => ({
      settlement,
      submission:
        submissions.find((s) => s.id === settlement.submissionId) ?? null,
      bounty: bounties.find((b) => b.id === settlement.bountyId) ?? null,
    }));
  const disputedSubmissions = submissions
    .filter((s) => s.developer === profile.address && s.status === "disputed")
    .sort((a, b) => b.id - a.id);
  const passportDisputes: PassportDispute[] = disputes
    .filter((d) => d.disputer === profile.address)
    .sort((a, b) => b.id - a.id)
    .map((dispute) => ({
      dispute,
      submission:
        submissions.find((s) => s.id === dispute.submissionId) ?? null,
      bounty: bounties.find((b) => b.id === dispute.bountyId) ?? null,
    }));
  return { profile, entries, disputedSubmissions, disputes: passportDisputes };
}

/**
 * Read a developer's Passport from the realm. Entries derive only from
 * settlements; the profile counters come from GetDeveloperProfile.
 */
export async function getPassport(
  address: string,
  rpcUrl: string = GNO_RPC_URL,
  realmPath: string = REALM_PATH,
): Promise<Passport> {
  const [profile, settlements, submissions, bounties, disputes] =
    await Promise.all([
      getDeveloperProfile(address, rpcUrl, realmPath),
      listSettlements(rpcUrl, realmPath),
      listSubmissions(rpcUrl, realmPath),
      listBounties(rpcUrl, realmPath),
      listDisputes(rpcUrl, realmPath),
    ]);
  return buildPassport(profile, settlements, submissions, bounties, disputes);
}

// ---------------------------------------------------------------------------
// Chain info + block-height deadlines
// ---------------------------------------------------------------------------

export interface ChainInfo {
  chainId: string;
  height: number;
}

/** Current height + chain ID from the RPC /status endpoint. */
export async function getChainInfo(
  rpcUrl: string = GNO_RPC_URL,
): Promise<ChainInfo> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetch(`${rpcUrl.replace(/\/$/, "")}/status`, {
      signal: ctrl.signal,
    });
  } catch (err) {
    throw new GnoQueryError(
      `cannot reach the Gno RPC at ${rpcUrl}: ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new GnoQueryError(`Gno RPC /status answered HTTP ${res.status}`);
  const json = (await res.json()) as {
    result?: {
      node_info?: { network?: string };
      sync_info?: { latest_block_height?: string };
    };
  };
  const height = Number(json.result?.sync_info?.latest_block_height ?? 0);
  const chainId = json.result?.node_info?.network ?? "";
  if (!height) throw new GnoQueryError("Gno RPC /status returned no height");
  return { chainId, height };
}

/** Onyx averages ~3.4s/block (measured 2026-12-05: 3.38s over 10 blocks). */
export const DEFAULT_BLOCK_TIME_SECONDS = 3.4;
/** Safety margin so a deadline survives block-time estimation error. */
export const DEADLINE_SAFETY_BLOCKS = 30;

async function blockTimeAt(
  rpcUrl: string,
  height: number,
): Promise<number | null> {
  const res = await fetch(
    `${rpcUrl.replace(/\/$/, "")}/block?height=${height}`,
  );
  if (!res.ok) return null;
  const json = (await res.json()) as {
    result?: { block?: { header?: { time?: string } } };
  };
  const t = json.result?.block?.header?.time;
  return t ? Date.parse(t) : null;
}

/** Mean block time over the last 10 blocks; falls back to the measured default. */
export async function estimateBlockTimeSeconds(
  rpcUrl: string = GNO_RPC_URL,
): Promise<number> {
  try {
    const { height } = await getChainInfo(rpcUrl);
    if (height < 11) return DEFAULT_BLOCK_TIME_SECONDS;
    const [t2, t1] = await Promise.all([
      blockTimeAt(rpcUrl, height),
      blockTimeAt(rpcUrl, height - 10),
    ]);
    if (t2 === null || t1 === null || t2 <= t1) return DEFAULT_BLOCK_TIME_SECONDS;
    const secs = (t2 - t1) / 1000 / 10;
    if (!Number.isFinite(secs) || secs <= 0 || secs > 60) {
      return DEFAULT_BLOCK_TIME_SECONDS;
    }
    return secs;
  } catch {
    return DEFAULT_BLOCK_TIME_SECONDS;
  }
}

/** Block height that corresponds to a wall-clock deadline. */
export function deadlineHeightFromDate(
  date: Date,
  currentHeight: number,
  blockTimeSeconds: number = DEFAULT_BLOCK_TIME_SECONDS,
): number {
  const secondsAhead = (date.getTime() - Date.now()) / 1000;
  if (secondsAhead <= 0) {
    throw new Error("deadline must be in the future");
  }
  return (
    currentHeight +
    Math.ceil(secondsAhead / blockTimeSeconds) +
    DEADLINE_SAFETY_BLOCKS
  );
}

/** Estimated wall-clock date for a block-height deadline. */
export function dateFromDeadlineHeight(
  deadlineHeight: number,
  currentHeight: number,
  blockTimeSeconds: number = DEFAULT_BLOCK_TIME_SECONDS,
): Date {
  const ms = (deadlineHeight - currentHeight) * blockTimeSeconds * 1000;
  return new Date(Date.now() + ms);
}

// ---------------------------------------------------------------------------
// Money + polling helpers
// ---------------------------------------------------------------------------

export function gnotToUgnot(gnot: number): number {
  const ugnot = Math.round(gnot * UGNOT_PER_GNOT);
  if (!Number.isFinite(ugnot) || ugnot <= 0) {
    throw new Error("budget must be a positive number of GNOT");
  }
  return ugnot;
}

export function formatGnot(ugnot: number): string {
  const whole = Math.trunc(ugnot / UGNOT_PER_GNOT);
  const frac = ugnot % UGNOT_PER_GNOT;
  if (frac === 0) return `${whole}`;
  return `${whole}.${String(frac).padStart(6, "0").replace(/0+$/, "")}`;
}

export function isExpectedChain(chainId: string): boolean {
  return chainId === GNO_CHAIN_ID;
}

/** Poll `fn` until `check` passes or the timeout elapses (for tx follow-up reads). */
export async function pollUntil<T>(
  fn: () => Promise<T>,
  check: (value: T) => boolean,
  { timeoutMs = 30_000, intervalMs = 2_000 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: T = await fn();
  while (!check(last)) {
    if (Date.now() > deadline) {
      // Do NOT return the stale value: callers used to display it as
      // "confirmed on-chain", which is exactly why the site needed a
      // manual refresh after every step. Throw so the caller can say the
      // change is still confirming (and keep the optimistic UI) instead
      // of presenting pre-transaction state as the new state.
      throw new GnoQueryError(
        "the realm has not recorded the change yet — it may still be confirming; the page will update when it lands",
      );
    }
    await new Promise((r) => setTimeout(r, intervalMs));
    last = await fn();
  }
  return last;
}

/**
 * Verify whether an action actually landed after the wallet reported a
 * failure. Adena can report TRANSACTION_REJECTED for a transaction that
 * was broadcast and confirmed anyway (seen live 2026-12-06 on the
 * review page: the wallet said "rejected" while the realm had already
 * recorded the rejection, so the site showed a red error for a decision
 * that had succeeded). A wallet failure is therefore not proof the
 * action did not happen — poll briefly for the expected outcome and
 * return true when the chain already shows it. Read errors count as
 * "not landed" so a transient RPC failure never masquerades as a
 * success; the caller then shows the wallet's error as before.
 */
export async function actionLanded<T>(
  read: () => Promise<T>,
  check: (value: T) => boolean,
  { timeoutMs = 10_000, intervalMs = 2_000 }: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<boolean> {
  try {
    await pollUntil(read, check, { timeoutMs, intervalMs });
    return true;
  } catch {
    return false;
  }
}
