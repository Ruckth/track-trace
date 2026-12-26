import assert from "node:assert/strict";
import test from "node:test";
import { carriesFiles, nothingFits, readFiles } from "../src/lib/file-drop";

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

test("Folders are told apart from files", () => {
  const photo = new File(["x"], "receipt.jpg", { type: "image/jpeg" });
  const entry = (file: File | null, isDirectory: boolean, name: string) => ({
    kind: "file", type: file?.type ?? "", getAsFile: () => file, webkitGetAsEntry: () => ({ isDirectory, name }),
  });
  const items = [entry(photo, false, "receipt.jpg"), entry(new File([], "Photos"), true, "Photos")];
  assert.deepEqual(readFiles({ items, files: [] } as unknown as DataTransfer), { files: [photo], folders: ["Photos"] });
  assert.deepEqual(readFiles({ items: [], files: [photo] } as unknown as DataTransfer), { files: [photo], folders: [] });
});
