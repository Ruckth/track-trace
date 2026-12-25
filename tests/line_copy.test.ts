import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { lineCopy } from "../src/features/line/line-copy";

/** Every text of one language by its path. A function gets names and numbers that hold no Thai. */
function texts(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (typeof value === "function") return texts(value(...Array.from({ length: value.length || 1 }, () => 2)), path);
  return Object.entries(value as object).flatMap(([key, child]) => texts(child, path ? `${path}.${key}` : key));
}

test("the LINE pages speak Thai in the Thai app, and only LINE's own names stay English", () => {
  const english = new Map(texts(lineCopy.en)), thai = texts(lineCopy.th);
  // LINE's console shows these words in English, so staff can find the same words there.
  const same = ["channelSecret", "channelToken", "hints", "webhookUrl"];
  assert.deepEqual(thai.filter(([path, text]) => !/[ก-๙]/.test(text) && !same.includes(path)), []);
  assert.deepEqual(thai.filter(([path, text]) => text === english.get(path) && !same.includes(path)), []);
  for (const [path, text] of [...english, ...thai]) assert.doesNotMatch(text, /feedback|\breports?\b|\bcards?\b/i, path);
});

test("the LINE pages keep no words outside the copy file", () => {
  const folder = new URL("../src/features/line/", import.meta.url);
  for (const file of readdirSync(folder).filter(name => name.endsWith(".tsx"))) {
    const source = readFileSync(new URL(file, folder), "utf8");
    // Two words or more between tags, or in an attribute people read.
    assert.deepEqual(source.match(/>[^<>{}=;()]*[A-Za-z]{2,} [A-Za-z]{2,}[^<>{}=;()]*</g) ?? [], [], file);
    assert.deepEqual(source.match(/(?:label|title|placeholder|aria-label)="[^"]*[A-Za-z]{2,}[^"]*"/g) ?? [], [], file);
  }
});
