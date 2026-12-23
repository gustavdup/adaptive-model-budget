// The API-equivalent price table (item 12): pure, no files, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CACHE_1H, CACHE_5M, DEFAULT_MODEL, NEWEST, PRICES, PRICES_AS_OF, familyOf, normalizeModel, priceOf, usdOf } from "../skills/agent-budget/scripts/prices.mjs";

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} != ${b}`);

test("PRICES_AS_OF is a real date, not ahead of today in any time zone", () => {
  assert.match(PRICES_AS_OF, /^\d{4}-\d{2}-\d{2}$/);
  const t = Date.parse(`${PRICES_AS_OF}T00:00:00Z`);
  // One day of slack: the date may be set in a time zone ahead of UTC.
  assert.ok(Number.isFinite(t) && t <= Date.now() + 24 * 3_600_000);
});

test("every key is normalised and every number is zero or more", () => {
  assert.ok(Object.keys(PRICES).length >= 15);
  for (const [k, v] of Object.entries(PRICES)) {
    assert.equal(normalizeModel(k), k, k);
    assert.deepEqual(Object.keys(v).sort(), ["cache_read", "input", "output"], k);
    for (const x of Object.values(v)) assert.ok(typeof x === "number" && Number.isFinite(x) && x >= 0, k);
    assert.ok(v.cache_read <= v.input && v.input <= v.output, k);
  }
  for (const id of Object.values(NEWEST)) assert.ok(Object.hasOwn(PRICES, id), id);
  assert.ok(Object.hasOwn(PRICES, DEFAULT_MODEL));
  assert.ok(Object.isFrozen(PRICES) && Object.isFrozen(PRICES["claude-opus-5-5"]));
});

test("normalizeModel drops case, a trailing [...], a date and cloud wrapping", () => {
  assert.equal(normalizeModel("Claude-Opus-5-5[1m]"), "claude-opus-5-5");
  assert.equal(normalizeModel("claude-haiku-4-5-20251001"), "claude-haiku-4-5");
  assert.equal(normalizeModel("claude-opus-4-5@20251101"), "claude-opus-4-5");
  assert.equal(normalizeModel("us.anthropic.claude-sonnet-4-5-20250929-v1:0"), "claude-sonnet-4-5");
  assert.equal(normalizeModel("anthropic.claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(normalizeModel("us-gov.anthropic.claude-opus-5-5"), "claude-opus-5-5");
  assert.equal(normalizeModel("  claude-fable-5-2 "), "claude-fable-5-2");
  assert.equal(normalizeModel(null), "");
  assert.equal(normalizeModel(42), "");
});

test("a known model has its own price, not flagged", () => {
  assert.deepEqual(priceOf("claude-opus-5-5"), { input: 4, output: 20, cache_read: 0.2, defaulted: false });
  assert.deepEqual(priceOf("claude-sonnet-5-5[1m]"), { input: 2, output: 10, cache_read: 0.1, defaulted: false });
  assert.equal(priceOf("claude-haiku-4-5-20251001").defaulted, false);
});

test("an unknown id of a family gets that family's newest price, flagged", () => {
  const f = priceOf("claude-fable-9-9");
  assert.equal(f.defaulted, true);
  assert.deepEqual({ ...f, defaulted: false }, { ...PRICES[NEWEST.fable], defaulted: false });
  assert.equal(priceOf("claude-3-5-sonnet-20241022").input, PRICES[NEWEST.sonnet].input);
  assert.equal(priceOf("claude-3-5-sonnet-20241022").defaulted, true);
  assert.equal(priceOf("claude-haiku-6").cache_read, PRICES[NEWEST.haiku].cache_read);
  assert.equal(priceOf("claude-mythos-preview").input, PRICES[NEWEST.mythos].input);
  // Opus 5.6 and Sonnet 5.6: on the price page, but no source gives their ids. Same price, flagged.
  assert.deepEqual(priceOf("claude-opus-5-6"), { ...PRICES["claude-opus-5-5"], defaulted: true });
  assert.deepEqual(priceOf("claude-sonnet-5-6"), { ...PRICES["claude-sonnet-5-5"], defaulted: true });
  assert.equal(familyOf("claude-opus-4-8"), "opus");
  assert.equal(familyOf("gpt-x"), null);
});

test("an id with no family gets the stated Opus default, flagged", () => {
  for (const id of ["<synthetic>", "something-else", "", null, undefined]) {
    const pr = priceOf(id);
    assert.equal(pr.defaulted, true);
    assert.equal(pr.input, PRICES[DEFAULT_MODEL].input);
    assert.match(DEFAULT_MODEL, /opus/);
  }
});

test("usdOf on a known vector", () => {
  // Opus 5.5: $4 in, $20 out, $0.20 cache read, cache writes 1.25x and 2x the input price.
  const u = { model: "claude-opus-5-5", input: 1000, output: 2000, cache_read: 100_000, cache_5m: 10_000, cache_1h: 5000 };
  const want = (1000 * 4 + 2000 * 20 + 100_000 * 0.2 + 10_000 * 4 * CACHE_5M + 5000 * 4 * CACHE_1H) / 1e6;
  close(usdOf(u), want);
  close(want, 0.154);
  close(usdOf({ model: "claude-sonnet-5-5", output: 1_000_000 }), 10);
  close(usdOf({ model: "claude-haiku-5-5", cache_read: 1_000_000 }), 0.01);
});

test("usdOf is always a number, 0 or more, and ignores bad fields", () => {
  assert.equal(usdOf(null), 0);
  assert.equal(usdOf({}), 0);
  assert.equal(usdOf({ model: "claude-opus-5-5", input: -5, output: "7", cache_read: NaN, cache_5m: Infinity }), 0);
  assert.equal(typeof usdOf({ model: "nobody", input: 10 }), "number");
  assert.ok(usdOf({ model: "nobody", input: 1e6 }) > 0, "an unknown model is priced at the default, not 0");
});
