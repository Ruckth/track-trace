import assert from "node:assert/strict";
import test from "node:test";
import { keepPicked, mentionAt, type PickedName } from "../shared/ticket-notes";

const people = [{ name: "Boy" }, { name: "Boy K" }, { name: "บอย" }, { name: "บอย เค" }];
const names = (text: string, picked: PickedName[] = []) => mentionAt(text, text.length, people, picked).matches.map(person => person.name);

test("a picked name is finished until something is changed in it", () => {
  for (const name of ["Boy", "บอย"]) {
    const picked = [{ at: 4, word: `@${name}` }];
    assert.deepEqual(names(`ask @${name} `, picked), []);
    assert.deepEqual(names(`ask @${name}`, picked), []);
    // Words written before it move it along.
    const before = `ask @${name} `, after = `please ${before}`;
    assert.deepEqual(names(after, keepPicked(picked, before, after)), []);
    // Changed inside, the list is back.
    const cut = before.slice(0, -2);
    assert.deepEqual(keepPicked(picked, before, cut), []);
    assert.ok(names(cut).length);
  }
});

test("a whole name with a space after it opens no list, also after the box is opened again", () => {
  assert.deepEqual(names("@Boy "), []);
  assert.deepEqual(names("@บอย "), []);
  assert.deepEqual(names("@Boy K"), ["Boy K"]);
  assert.deepEqual(names("@บอย เ"), ["บอย เค"]);
  assert.deepEqual(names("@Bo"), ["Boy", "Boy K"]);
});
