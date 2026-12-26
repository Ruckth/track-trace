import assert from "node:assert/strict";
import test from "node:test";
import { ConvexError } from "convex/values";
import { definitiveUploadRejection, reconcileUploadWrite } from "../shared/upload-receipt";
import { internalError, remoteError } from "../scripts/ticket/errors";

test("any coded Convex rejection is definitive, including INTERNAL_ERROR and new codes", async () => {
  for (const code of ["INTERNAL_ERROR", "NEW_SERVER_REJECTION"]) {
    const error = new ConvexError({ code });
    let calls = 0;
    assert.equal(definitiveUploadRejection(error), true);
    await assert.rejects(reconcileUploadWrite(async () => { calls++; throw error; }), value => value === error);
    assert.equal(calls, 1);
  }
  let calls = 0;
  try {
    await reconcileUploadWrite(async () => { calls++; throw new Error("Transport failed"); });
    assert.fail("Expected unknown outcome");
  } catch (error) {
    assert.match(String(error), /UPLOAD_WRITE_UNKNOWN/);
    assert.equal(definitiveUploadRejection(error), false);
  }
  assert.equal(calls, 2);
});

test("local CLI errors, capitalized messages and unknown server codes never prove rollback", async () => {
  for (const error of [
    remoteError("Image upload outcome is unknown"), internalError("Unexpected local failure"),
    new Error("VERSION_CONFLICT"), { code: "VERSION_CONFLICT" },
    new ConvexError({ code: "UPLOAD_RECORDING_UNKNOWN" }), new ConvexError("UPLOAD_WRITE_UNKNOWN"),
    { data: { code: "UPLOAD_WRITE_UNKNOWN" } },
  ]) {
    assert.equal(definitiveUploadRejection(error), false);
    let calls = 0;
    await assert.rejects(reconcileUploadWrite(async () => { calls++; throw error; }), /UPLOAD_WRITE_UNKNOWN/);
    assert.equal(calls, 2);
  }
  assert.equal(definitiveUploadRejection({ data: { code: "VERSION_CONFLICT" } }), true);
  assert.equal(definitiveUploadRejection(new ConvexError("Rejected")), true);
});
