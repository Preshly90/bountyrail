// Unit tests for the global on-chain refresh signal (src/lib/chainRefresh.ts).
// The signal is what makes every page update immediately after a
// wallet-approved transaction, instead of waiting for a manual refresh.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  getChainRefreshToken,
  notifyChainChanged,
  subscribeChainRefresh,
} from "./chainRefresh";

test("notifyChainChanged bumps the token", () => {
  const before = getChainRefreshToken();
  notifyChainChanged();
  assert.equal(getChainRefreshToken(), before + 1);
  notifyChainChanged();
  assert.equal(getChainRefreshToken(), before + 2);
});

test("subscribers are called on notify and not after unsubscribe", () => {
  let calls = 0;
  const unsubscribe = subscribeChainRefresh(() => {
    calls += 1;
  });
  notifyChainChanged();
  assert.equal(calls, 1);
  notifyChainChanged();
  assert.equal(calls, 2);
  unsubscribe();
  notifyChainChanged();
  assert.equal(calls, 2);
});

test("multiple subscribers are all notified", () => {
  let a = 0;
  let b = 0;
  const offA = subscribeChainRefresh(() => {
    a += 1;
  });
  const offB = subscribeChainRefresh(() => {
    b += 1;
  });
  notifyChainChanged();
  assert.equal(a, 1);
  assert.equal(b, 1);
  offA();
  offB();
});
