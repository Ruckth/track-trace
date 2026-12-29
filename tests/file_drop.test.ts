import assert from "node:assert/strict";
import test from "node:test";
import { addPlace, carriesFiles, handOver, keepFor, nothingFits, readFiles, whyNot, type DroppedFiles } from "../src/lib/file-drop";

const drag = (types: string[], defaultPrevented = false) => ({ defaultPrevented, dataTransfer: { types } as unknown as DataTransfer });
const item = (type: string, kind = "file") => ({ kind, type });

test("Only files are caught, and not those another part has taken", () => {
  assert.equal(carriesFiles(drag(["Files"])), true);
  assert.equal(carriesFiles(drag(["text/plain"])), false);
  assert.equal(carriesFiles(drag(["Files"], true)), false);
  assert.equal(carriesFiles({ defaultPrevented: false, dataTransfer: null }), false);
});

test("A drag is refused before the drop only when nothing in it can be a photo or video", () => {
  assert.equal(nothingFits([item("application/pdf")]), true);
  assert.equal(nothingFits([item("application/pdf"), item("image/jpeg")]), false);
  assert.equal(nothingFits([item("video/mp4")]), false);
  // HEIC on some systems, and every file in older Safari.
  assert.equal(nothingFits([item("")]), false);
  assert.equal(nothingFits([]), false);
});

test("A drag says why nothing of it can be added: another kind of file, or no room", () => {
  const place = (photos: number, videos: number) => ({ room: () => ({ photos, videos }) });
  assert.equal(whyNot(place(10, 3), [item("application/pdf")]), "type");
  assert.equal(whyNot(place(0, 3), [item("image/jpeg"), item("image/png")]), "photos");
  assert.equal(whyNot(place(4, 0), [item("video/mp4")]), "videos");
  // One of them still fits, or the browser does not say what it is.
  assert.equal(whyNot(place(0, 3), [item("image/jpeg"), item("video/mp4")]), undefined);
  assert.equal(whyNot(place(1, 0), [item("")]), undefined);
  assert.equal(whyNot(place(1, 0), []), undefined);
});

test("Folders are told apart from files", () => {
  const photo = new File(["x"], "receipt.jpg", { type: "image/jpeg" });
  const entry = (file: File | null, isDirectory: boolean, name: string) => ({
    kind: "file", type: file?.type ?? "", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory, name }),
  });
  const items = [entry(photo, false, "receipt.jpg"), entry(new File([], "Photos"), true, "Photos")];
  assert.deepEqual(readFiles({ items, files: [] } as unknown as DataTransfer), { files: [photo], folders: ["Photos"] });
  assert.deepEqual(readFiles({ items: [], files: [photo] } as unknown as DataTransfer), { files: [photo], folders: [] });
});

test("Files dropped on an issue wait for its reply box, once, and go straight in when it is open", () => {
  const files = (name: string): DroppedFiles => ({ files: [new File(["x"], name, { type: "image/jpeg" })], folders: [] });
  const taken: string[][] = [];
  const box = (name: string) => addPlace({} as Element, { name, label: "", room: () => ({ photos: 10, videos: 3 }), take: dropped => { taken.push([name, ...dropped.files.map(file => file.name)]); } });
  handOver("issue b", files("one.jpg"));
  handOver("issue b", files("two.jpg"));
  const closeA = box("issue a");
  assert.deepEqual(taken, []);
  const closeB = box("issue b");
  assert.deepEqual(taken, [["issue b", "one.jpg", "two.jpg"]]);
  handOver("issue b", files("three.jpg"));
  assert.deepEqual(taken.at(-1), ["issue b", "three.jpg"]);
  closeA();
  closeB();
  const close = box("issue b");
  assert.equal(taken.length, 2, "nothing is given twice");
  close();
});

test("Files for a part that never opened are not given to it much later", context => {
  context.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const files = (name: string): DroppedFiles => ({ files: [new File(["x"], name, { type: "image/jpeg" })], folders: [] });
  const taken: string[] = [];
  const open = () => addPlace({} as Element, { name: "new", label: "", room: () => ({ photos: 10, videos: 3 }), take: dropped => { taken.push(...dropped.files.map(file => file.name)); } });
  keepFor("new", files("old.jpg"));
  context.mock.timers.tick(60_000);
  open()();
  assert.deepEqual(taken, []);
  // New files do not bring the old ones along.
  keepFor("new", files("older.jpg"));
  context.mock.timers.tick(60_000);
  keepFor("new", files("now.jpg"));
  open()();
  assert.deepEqual(taken, ["now.jpg"]);
});
