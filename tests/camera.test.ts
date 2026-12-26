import assert from "node:assert/strict";
import test from "node:test";
import { cameraProblem, cameraVideo, insideApp, isAndroidChrome, stopCameraStream, supportsCamera, type CameraProvider } from "../src/lib/camera";
import { cameraCopy } from "../src/lib/camera-copy";

test("the camera is asked for a picture large enough to read, as a wish and never as a must", () => {
  assert.deepEqual(cameraVideo("environment"), { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1440 } });
  assert.deepEqual(cameraVideo("user", false), { facingMode: { ideal: "user" } });
  assert.doesNotMatch(JSON.stringify([cameraVideo("environment"), cameraVideo("user", false)]), /exact|min|aspectRatio/);
});

test("camera support detection rejects missing APIs", () => {
  assert.equal(supportsCamera({ getUserMedia: async () => ({}) as MediaStream }), true);
  assert.equal(supportsCamera(undefined), false);
  assert.equal(supportsCamera({ getUserMedia: undefined } as unknown as CameraProvider), false);
});

test("closing the camera stops every media track", () => {
  const stopped: string[] = [];
  const stream = {
    getTracks: () => [
      { stop: () => stopped.push("video") },
      { stop: () => stopped.push("audio") },
    ],
  } as unknown as Pick<MediaStream, "getTracks">;

  stopCameraStream(stream);
  assert.deepEqual(stopped, ["video", "audio"]);
});

test("each refusal of the browser has its own help, in both languages", () => {
  const problems = { NotAllowedError: "blocked", SecurityError: "blocked", NotFoundError: "none", OverconstrainedError: "none", NotReadableError: "busy", AbortError: "busy", TypeError: "ended" } as const;
  for (const [name, problem] of Object.entries(problems)) {
    assert.equal(cameraProblem(new DOMException("no", name)), problem, name);
    assert.notEqual(cameraCopy.th[problem], cameraCopy.en[problem]);
  }
  assert.equal(cameraProblem(undefined), "ended");
});

test("pages inside other apps are known by the name of the browser", () => {
  const android = "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) ";
  const phone = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ";
  const names = {
    chrome: `${android}Chrome/140.0.0.0 Mobile Safari/537.36`,
    safari: `${phone}Version/18.6 Mobile/15E148 Safari/604.1`,
    line: `${phone}Safari Line/15.12.0`,
    lineAndroid: "Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36 Line/15.12.0/IAB",
    facebook: `${phone}Mobile/15E148 [FBAN/FBIOS;FBAV/530.0.0]`,
    webview: "Mozilla/5.0 (Linux; Android 15; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36",
  };
  assert.deepEqual(Object.fromEntries(Object.entries(names).map(([name, agent]) => [name, [insideApp(agent), isAndroidChrome(agent)]])), {
    chrome: [null, true], safari: [null, false], line: ["line", false], lineAndroid: ["line", false], facebook: ["other", false], webview: ["other", false],
  });
});
