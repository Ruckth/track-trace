import assert from "node:assert/strict";
import test from "node:test";
import { BOLTS_PER_TOKEN } from "../shared/shop-rules";
import { shopCopy } from "../src/features/shop/shop-copy";
import { clampSwap, jarFill, jarStage, MAX_SWAP, QUICK_PICKS, swapState } from "../src/features/shop/token-view";

test("a swap is 1 to 100 whole tokens", () => {
  assert.equal(MAX_SWAP, 100);
  assert.deepEqual(QUICK_PICKS, [1, 5, 10]);
  assert.equal(clampSwap(0), 1);
  assert.equal(clampSwap(-4), 1);
  assert.equal(clampSwap(101), 100);
  assert.equal(clampSwap(4.6), 5);
  assert.equal(clampSwap(Number.NaN), 1);
});

test("each token costs 20 Bolts", () => {
  assert.equal(BOLTS_PER_TOKEN, 20);
  assert.deepEqual(swapState(120, 5), { tokens: 5, cost: 100, need: 0, canSwap: true, canAny: true });
  assert.deepEqual(swapState(120, 10), { tokens: 10, cost: 200, need: 80, canSwap: false, canAny: true });
});

test("fewer than 20 Bolts, or a debt, can't buy a token", () => {
  assert.deepEqual(swapState(19, 1), { tokens: 1, cost: 20, need: 1, canSwap: false, canAny: false });
  assert.deepEqual(swapState(-30, 1), { tokens: 1, cost: 20, need: 50, canSwap: false, canAny: false });
  assert.equal(swapState(20, 1).canSwap, true);
});

test("the jar fills in four stages", () => {
  assert.deepEqual([0, 1, 9, 10, 29, 30, 500].map(jarStage), [0, 1, 1, 2, 2, 3, 3]);
  // The stand-in jar is drawn visibly fuller at each stage, and empty with no tokens.
  assert.deepEqual([0, 1, 10, 30].map(jarFill), [0, 30, 60, 90]);
});

test("the jar's visible count is part of its name, in English and Thai", () => {
  for (const language of ["en", "th"] as const) {
    const copy = shopCopy[language];
    for (const tokens of [0, 1, 12, 1500]) assert.ok(copy.jar(tokens).includes(copy.jarTag(tokens)), `${language} ${tokens}`);
  }
});
