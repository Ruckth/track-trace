import assert from "node:assert/strict";
import test from "node:test";
import { CATALOGUE, CATALOGUE_VERSION, levelForExp, LEVELS, nextLevelAt, RATE_VERSION, unlockedAreas } from "../shared/shop-rules";
import type { ShopProgress } from "../shared/shop-contracts";
import {
  cardState, failureText, newRequestId, outArt, requestBook, staleStore, storeFailure, storeSections, storeTabFor,
  switchText, tokenCards, wardrobe,
} from "../src/features/shop/store-view";
import { CABINET_ACCENTS } from "../src/features/shop/scene";
import { shopCopy } from "../src/features/shop/shop-copy";

function progress(exp: number, change: Partial<ShopProgress> = {}): ShopProgress {
  const opened = change.opened ?? true;
  const level = levelForExp(exp);
  return {
    opened, openedAt: opened ? 1 : null, characterId: "bob:1",
    exp, level, levelFloor: LEVELS[level - 1].exp, nextLevelAt: nextLevelAt(level),
    bolts: 0, tokens: 0, unlocked: unlockedAreas(opened, level), openings: [], seenLevel: level,
    inventory: [], versions: { level: 1, catalogue: CATALOGUE_VERSION, rate: RATE_VERSION },
    ...change,
  };
}
const item = (itemId: string) => CATALOGUE.find(entry => entry.itemId === itemId)!;
const owned = (...ids: string[]) => ids.map(itemId => ({ itemId, out: true, version: 0 }));

test("a card offers to buy when the balance covers the price", () => {
  assert.deepEqual(cardState(item("potted-fern"), progress(0, { bolts: 10 })),
    { kind: "buy", home: { kind: "area", area: "front_desk", open: true, opensAt: 1 } });
  assert.deepEqual(cardState(item("work-apron"), progress(0, { bolts: 25 })), { kind: "buy", home: { kind: "character" } });
});

test("a short card counts the missing Bolts, including a debt", () => {
  assert.deepEqual(cardState(item("shop-cat"), progress(0, { bolts: 40 })),
    { kind: "short", need: 20, home: { kind: "area", area: "front_desk", open: true, opensAt: 1 } });
  const debt = cardState(item("potted-fern"), progress(0, { bolts: -10 }));
  assert.equal(debt.kind === "short" && debt.need, 20);
});

test("token-priced things are checked against tokens, not Bolts", () => {
  const paint = item("cabinet-paint-sunset");
  assert.deepEqual(cardState(paint, progress(0, { bolts: 999, tokens: 1 })),
    { kind: "short", need: 2, home: { kind: "area", area: "arcade", open: true, opensAt: 1 } });
  assert.equal(cardState(paint, progress(0, { tokens: 3 })).kind, "buy");
});

test("later tiers are silhouettes until their level, and unlisted ones stay silhouettes after it", () => {
  assert.deepEqual(cardState(item("red-hoodie"), progress(50, { bolts: 999 })), { kind: "tier_locked", tier: 2, level: 5, soon: false });
  assert.equal(cardState(item("red-hoodie"), progress(80, { bolts: 999 })).kind, "buy");
  assert.deepEqual(cardState(item("telescope"), progress(280, { bolts: 999 })), { kind: "tier_locked", tier: 3, level: 10, soon: false });
  // The truck's things are not listed until their art ships.
  assert.deepEqual(cardState(item("telescope"), progress(360, { bolts: 999 })), { kind: "tier_locked", tier: 3, level: 10, soon: true });
});

test("a thing for a locked room can be bought and waits there", () => {
  assert.deepEqual(cardState(item("parts-bins"), progress(0, { bolts: 30 })),
    { kind: "buy", home: { kind: "area", area: "parts_room", open: false, opensAt: 3 } });
  assert.deepEqual(cardState(item("pegboard-tool-set"), progress(0, { bolts: 0 })),
    { kind: "short", need: 30, home: { kind: "area", area: "workbench", open: false, opensAt: 2 } });
  assert.deepEqual(cardState(item("pegboard-tool-set"), progress(10, { bolts: 30 })),
    { kind: "buy", home: { kind: "area", area: "workbench", open: true, opensAt: 2 } });
});

test("owned wins over every other state, even after a level drop", () => {
  assert.deepEqual(cardState(item("red-hoodie"), progress(0, { inventory: owned("red-hoodie") })), { kind: "owned" });
  assert.deepEqual(cardState(item("telescope"), progress(0, { inventory: owned("telescope") })), { kind: "owned" });
});

test("the store lists all 24 things as the cart, the van and the truck", () => {
  const sections = storeSections(progress(0));
  assert.deepEqual(sections.map(section => [section.tier, section.level, section.cards.length]), [[1, 1, 8], [2, 5, 8], [3, 10, 8]]);
  assert.ok(sections[0].cards.every(card => card.state.kind !== "tier_locked"));
  assert.ok(sections[1].cards.every(card => card.state.kind === "tier_locked"));
});

test("the token tab sells the three cabinet things", () => {
  assert.deepEqual(tokenCards(progress(0)).map(card => card.item.itemId), ["cabinet-paint-sunset", "marquee-light", "high-score-board"]);
});

test("outfits and hats are listed with the character", () => {
  const p = progress(80, { inventory: [
    { itemId: "work-apron", out: false, version: 2 }, { itemId: "overalls", out: true, version: 1 }, { itemId: "potted-fern", out: true, version: 0 },
  ] });
  assert.deepEqual(wardrobe(p).map(row => [row.item.itemId, row.out]), [["work-apron", false], ["overalls", true]]);
});

test("the supply vehicle opens For sale and the cabinet opens Arcade tokens", () => {
  assert.equal(storeTabFor("street"), "sale");
  assert.equal(storeTabFor("arcade"), "tokens");
  assert.equal(storeTabFor("workbench"), null);
});

test("a newer catalogue or rate, or the server saying so, locks the store until a reload", () => {
  const versions = (change: Partial<ShopProgress["versions"]>) =>
    progress(0, { versions: { level: 1, catalogue: CATALOGUE_VERSION, rate: RATE_VERSION, ...change } });
  assert.equal(staleStore(progress(0)), null);
  assert.equal(staleStore(versions({ catalogue: CATALOGUE_VERSION + 1 })), "CATALOGUE_CHANGED");
  assert.equal(staleStore(versions({ rate: RATE_VERSION + 1 })), "RATE_CHANGED");
  // The server's answer can arrive before progress shows the new version.
  assert.equal(staleStore(progress(0), "RATE_CHANGED"), "RATE_CHANGED");
  assert.equal(staleStore(progress(0), "CATALOGUE_CHANGED"), "CATALOGUE_CHANGED");
});

/** sessionStorage for one browser tab: it outlives every book made over it, as across a reload. */
function tabStorage() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}
const lost = () => Promise.reject(new TypeError("Failed to fetch"));
const refused = (code: string) => () => Promise.reject({ data: { code } });
const ok = () => Promise.resolve("receipt");

const staffIntent = (intent: string, staffId = "staff-a") => ({ staffId, intent });

test("a lost swap replays its original ID and rate version across reloads and account switches", async () => {
  const storage = tabStorage();
  let n = 0;
  const createBook = () => requestBook(() => storage, () => `id-${++n}`);
  const original = staffIntent("tokens:5");
  const page = createBook();
  const charges = new Map<string, number>();
  const receipts = new Set<string>();
  const swap = (staffId: string, loseReply: boolean) => async ({ requestId, version }: { requestId: string; version: number }) => {
    const receipt = JSON.stringify([staffId, requestId, version]);
    if (!receipts.has(receipt)) {
      receipts.add(receipt);
      charges.set(staffId, (charges.get(staffId) ?? 0) + 1);
    }
    if (loseReply) return lost();
    return ok();
  };

  assert.equal((await page.send(original, 1, swap("staff-a", true))).ok, false);
  assert.equal((await page.send(original, 1, swap("staff-a", true))).ok, false);
  assert.equal((await page.send(staffIntent("tokens:5", "staff-b"), 1, swap("staff-b", false))).ok, true);
  const reloaded = createBook();
  assert.equal(reloaded.has(original), true);
  assert.deepEqual(await reloaded.send(original, 2, swap("staff-a", false)), { ok: true, value: "receipt" });
  assert.deepEqual(Object.fromEntries(charges), { "staff-a": 1, "staff-b": 1 });
  assert.equal(storage.items.size, 0);
  assert.equal(reloaded.has(original), false);

  await reloaded.send(original, 2, swap("staff-a", false));
  assert.equal(charges.get("staff-a"), 2, "a newly confirmed swap gets a new ID after settlement");
});

test("unknown outcomes and different intents keep independent IDs until a definitive answer", async () => {
  let n = 0;
  const storage = tabStorage();
  const book = requestBook(() => storage, () => `id-${++n}`);
  const cat = staffIntent("item:shop-cat");
  const fern = staffIntent("item:potted-fern");
  const sent: string[] = [];
  const buy = (answer: () => Promise<unknown>) => ({ requestId }: { requestId: string }) => { sent.push(requestId); return answer(); };

  await book.send(cat, 1, buy(lost));
  await book.send(fern, 1, buy(refused("INTERNAL_ERROR")));
  await book.send(cat, 1, buy(refused("NOT_ENOUGH_BOLTS")));
  await book.send(fern, 2, buy(refused("CATALOGUE_CHANGED")));
  await book.send(fern, 2, buy(lost));
  assert.deepEqual(sent, ["id-1", "id-2", "id-1", "id-2", "id-3"]);
});

test("a swap refused for insufficient Bolts clears the pending request and the next swap gets a fresh ID", async () => {
  const storage = tabStorage();
  let n = 0;
  const book = requestBook(() => storage, () => `id-${++n}`);
  const intent = staffIntent("tokens:5");
  const sent: string[] = [];

  await book.send(intent, 1, ({ requestId }) => {
    sent.push(requestId);
    return refused("NOT_ENOUGH_BOLTS")();
  });
  assert.equal(book.has(intent), false);
  await book.send(intent, 1, ({ requestId }) => {
    sent.push(requestId);
    return ok();
  });
  assert.deepEqual(sent, ["id-1", "id-2"]);
});

test("a failed storage write prevents a charge, including when reloading a pending request", async () => {
  const storage = tabStorage();
  const intent = staffIntent("tokens:5");
  const page = requestBook(() => storage, () => "id-1");
  await page.send(intent, 1, lost);
  const full = requestBook(() => ({
    ...storage,
    setItem: () => { throw new DOMException("full", "QuotaExceededError"); },
  }), () => "id-2");
  let sends = 0;
  const charge = async () => { sends++; };
  const failed = { ok: false, failure: { code: "STORAGE_UNAVAILABLE", reload: false, keepRequest: true } };
  assert.deepEqual(await full.send(intent, 1, charge), failed);
  assert.deepEqual(await full.send(staffIntent("tokens:1"), 1, charge), failed);
  const blocked = requestBook(() => { throw new DOMException("blocked", "SecurityError"); }, () => "id-3");
  assert.deepEqual(await blocked.send(intent, 1, charge), failed);
  assert.equal(sends, 0);
  assert.equal(page.has(intent), true);
  assert.match(newRequestId({ getRandomValues: crypto.getRandomValues.bind(crypto) }), /^[0-9a-f]{32}$/);
});

test("a reopened store cannot start the same pending mutation again before it settles", async () => {
  const storage = tabStorage();
  const book = requestBook(() => storage, () => "id-1");
  const intent = staffIntent("tokens:5");
  let settle = (_receipt: string) => {};
  const receipt = new Promise<string>(resolve => { settle = resolve; });
  const first = book.send(intent, 1, () => receipt);
  const second = await book.send(intent, 1, () => assert.fail("sent a second mutation"));
  assert.equal(second.ok, false);
  settle("receipt");
  assert.deepEqual(await first, { ok: true, value: "receipt" });
  assert.equal(book.has(intent), false);
});

test("failures say whether to reload and whether the request ID survives", () => {
  assert.deepEqual(storeFailure({ data: { code: "CATALOGUE_CHANGED" } }), { code: "CATALOGUE_CHANGED", reload: true, keepRequest: false });
  assert.deepEqual(storeFailure({ data: { code: "RATE_CHANGED" } }), { code: "RATE_CHANGED", reload: true, keepRequest: false });
  assert.deepEqual(storeFailure({ data: { code: "REQUEST_ID_CONFLICT" } }), { code: "REQUEST_ID_CONFLICT", reload: false, keepRequest: false });
  assert.deepEqual(storeFailure({ data: { code: "INVALID_AMOUNT" } }), { code: "INVALID_AMOUNT", reload: false, keepRequest: false });
  for (const [raw, code, keepRequest] of [
    ["SHOP_CLOSED", "SHOP_CLOSED", false],
    ["ITEM_UNAVAILABLE", "ITEM_UNAVAILABLE", false],
    ["ITEM_LOCKED", "ITEM_LOCKED", false],
    ["ITEM_OWNED", "ITEM_OWNED", false],
    ["NOT_ENOUGH_BOLTS", "NOT_ENOUGH_BOLTS", false],
    ["NOT_ENOUGH_TOKENS", "NOT_ENOUGH_TOKENS", false],
    ["NAMED_STAFF_REQUIRED", "NAMED_STAFF_REQUIRED", true],
    ["INTERNAL_ERROR", "OTHER", true],
    ["STAFF_ONLY", "OTHER", true],
    [null, null, true],
  ] as const) {
    const error = raw === null ? new TypeError("Failed to fetch") : { data: { code: raw } };
    assert.deepEqual(storeFailure(error), { code, reload: false, keepRequest });
  }
  for (const code of ["REQUIRED_REQUEST_ID", "REQUEST_ID_TOO_LONG", "INVALID_REQUEST_ID"]) {
    assert.deepEqual(storeFailure({ data: { code } }), { code: "OTHER", reload: false, keepRequest: false });
  }
});

test("every failure has plain words in English and Thai, never a raw code", () => {
  const codes = ["NAMED_STAFF_REQUIRED", "STAFF_ONLY", "REQUIRED_REQUEST_ID", "REQUEST_ID_TOO_LONG", "INVALID_REQUEST_ID", "INTERNAL_ERROR", "NOT_ENOUGH_BOLTS", "SOMETHING_NEW"];
  for (const language of ["en", "th"] as const) {
    const copy = shopCopy[language];
    for (const code of codes) {
      const text = failureText(copy, storeFailure({ data: { code } }));
      assert.ok(text.length > 0 && !/[A-Z]{2,}_[A-Z]/.test(text), `${language} ${code}: ${text}`);
    }
    assert.equal(failureText(copy, storeFailure(new TypeError("Failed to fetch"))), copy.unknownError);
    assert.equal(failureText(copy, { code: "OTHER" }), copy.otherError);
    assert.equal(failureText(copy, { code: "STORAGE_UNAVAILABLE" }), copy.storageUnavailable);
  }
});

test("things that are out draw their sprite, otherwise the furnished clip of their bay or a colour on the cabinet", () => {
  const inventory = [
    { itemId: "potted-fern", out: true, version: 0 },
    { itemId: "pegboard-tool-set", out: false, version: 1 },
    { itemId: "parts-bins", out: true, version: 0 },
    { itemId: "work-apron", out: true, version: 0 },
    { itemId: "cabinet-paint-sunset", out: true, version: 0 },
    { itemId: "marquee-light", out: false, version: 1 },
  ];
  const none = () => false;
  // Level 3: the fern draws the Front desk clip; the pegboard and the marquee light are put away.
  assert.deepEqual(outArt(progress(30, { inventory }), 3, none),
    { sprites: [], bays: ["front_desk", "parts_room"], cabinet: ["cabinet-paint-sunset"] });
  // Level 1, or while a level-up still holds the shutter down: the Parts room stays shut.
  assert.deepEqual(outArt(progress(30, { inventory }), 2, none).bays, ["front_desk"]);
  assert.deepEqual(outArt(progress(0, { inventory, opened: false }), 0, none).bays, []);
  // A sprite replaces the clip for its bay.
  const fern = (key: string) => key === "item:potted-fern";
  assert.deepEqual(outArt(progress(30, { inventory }), 3, fern),
    { sprites: ["item:potted-fern"], bays: ["parts_room"], cabinet: ["cabinet-paint-sunset"] });
  assert.deepEqual(outArt(progress(30, { inventory }), 3, key => key === "item:cabinet-paint-sunset").cabinet, []);
  // Every cabinet thing has a stand-in colour.
  for (const card of tokenCards(progress(0))) assert.match(CABINET_ACCENTS[card.item.itemId] ?? "", /^#[0-9a-f]{6}$/, card.item.itemId);
});

test("an Out / Put away switch is named by its visible word first, in English and Thai", () => {
  for (const language of ["en", "th"] as const) {
    const copy = shopCopy[language];
    for (const out of [true, false]) {
      const text = switchText(copy, out, copy.itemName("potted-fern"));
      assert.equal(text.visible, out ? copy.isOut : copy.putAway);
      assert.ok(text.name.startsWith(text.visible) && text.name.includes(copy.itemName("potted-fern")), `${language} ${out}: ${text.name}`);
    }
  }
});

test("every buy button names its thing, in English and Thai", () => {
  for (const copy of (["en", "th"] as const).map(language => shopCopy[language])) {
    const names = CATALOGUE.map(entry => copy.forItem(copy.buyFor(copy.price(entry.price.currency, entry.price.amount)), copy.itemName(entry.itemId)));
    assert.equal(new Set(names).size, CATALOGUE.length);
    // The visible text leads the name, so voice control still matches it.
    assert.ok(names[0].startsWith(copy.buyFor(copy.price(CATALOGUE[0].price.currency, CATALOGUE[0].price.amount))));
  }
});
