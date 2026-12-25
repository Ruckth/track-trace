import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { rectIntersection, type ClientRect, type CollisionDetection } from "@dnd-kit/core";
import { pointerFirstCollision } from "../src/components/reui/kanban";

type Args = Parameters<CollisionDetection>[0];
const rect = (left: number, right: number, top = 100, bottom = 700): ClientRect =>
  ({ left, right, top, bottom, width: right - left, height: bottom - top });
// Measured at 1280 px: five lanes side by side, and a dragged card as wide as the one it left,
// mostly left of the pointer because the handle sits near the card's right edge.
const lanes: Record<string, ClientRect> = { new: rect(28, 266), acknowledged: rect(274, 513), in_progress: rect(521, 759), waiting: rect(767, 1006), done: rect(1014, 1252) };
const card = (pointer: number) => rect(pointer - 203, pointer + 17, 200, 320);
const args = (pointer: { x: number; y: number } | null, overlay = card(pointer!.x)): Args => ({
  active: { id: "ticket", data: { current: {} }, rect: { current: { initial: null, translated: null } } },
  collisionRect: overlay,
  droppableRects: new Map(Object.entries(lanes)),
  droppableContainers: Object.keys(lanes).map(id => ({ id, key: id, data: { current: {} }, disabled: false, node: { current: null }, rect: { current: lanes[id] } })),
  pointerCoordinates: pointer,
} as unknown as Args);
const first = (detect: CollisionDetection, input: Args) => detect(input)[0]?.id;

test("a mouse drop goes to the lane under the pointer, not the lane the card overlaps most", () => {
  for (const [x, overlapped, under] of [[790, "in_progress", "waiting"], [1040, "waiting", "done"], [300, "new", "acknowledged"]] as const) {
    const input = args({ x, y: 250 });
    assert.equal(first(rectIntersection, input), overlapped);
    assert.equal(first(pointerFirstCollision, input), under);
  }
  assert.equal(first(pointerFirstCollision, args({ x: 240, y: 250 })), "new");
});

test("without a pointer under any lane, the drop falls back to rectangle overlap", () => {
  // Keyboard drags have no pointer coordinates.
  assert.equal(first(pointerFirstCollision, args(null, rect(1023, 1243, 200, 320))), "done");
  // A pointer in the gap between lanes still resolves to the overlapped lane.
  assert.equal(first(pointerFirstCollision, args({ x: 763, y: 250 })), "in_progress");
});

test("the staff board uses pointer-first drops and the shared board passes the choice to dnd-kit", () => {
  const source = (file: string) => readFileSync(new URL(`../src/components/${file}`, import.meta.url), "utf8");
  assert.match(source("staff-board.tsx"), /collisionDetection=\{pointerFirstCollision\}/);
  assert.match(source("reui/kanban.tsx"), /<DndContext[^>]*collisionDetection=\{collisionDetection\}/s);
});
