// When the camera runs, with a false camera, a false page and a false clock.
import assert from "node:assert/strict";
import { test } from "node:test";
import { CameraSession, WAKE_MS } from "../src/lib/camera-session";

type Torch = boolean | boolean[] | undefined;
class Track extends EventTarget {
  stopped = 0; kind = "video"; readyState = "live"; settings = { width: 1920, height: 1440 };
  asked: MediaTrackConstraints[] = [];
  refuses = false; shrinks = false;
  constructor(readonly torch: Torch) { super(); }
  stop() { this.stopped++; }
  getCapabilities() { return { torch: this.torch }; }
  getSettings() { return this.settings; }
  async applyConstraints(wanted: MediaTrackConstraints) {
    this.asked.push(wanted);
    if (this.refuses) throw new DOMException("no", "OverconstrainedError");
    if (this.shrinks) this.settings = { width: 640, height: 480 };
  }
}
type Answer = Track | string | Promise<Track>;
function stand(answers: Answer[] = [], { cameras = 1 } = {}) {
  const asked: MediaStreamConstraints[] = [], waits: number[] = [], log: string[] = [];
  const page = Object.assign(new EventTarget(), { hidden: false });
  const clock = { now: 1_000 };
  const session = new CameraSession({
    provider: {
      getUserMedia: async constraints => {
        asked.push(constraints!);
        log.push("asked");
        const answer = await (answers.shift() ?? new Track(undefined));
        if (typeof answer === "string") throw new DOMException("no", answer);
        const stop = answer.stop.bind(answer);
        answer.stop = () => { log.push("stopped"); stop(); };
        return { getTracks: () => [answer], getVideoTracks: () => [answer] } as unknown as MediaStream;
      },
      enumerateDevices: async () => Array.from({ length: cameras }, () => ({ kind: "videoinput" }) as MediaDeviceInfo),
    },
    page: page as unknown as Document, now: () => clock.now, wait: async ms => { waits.push(ms); },
  });
  const stage = () => session.getState().stage;
  const live = async () => { await session.start(); session.playing(); await Promise.resolve(); };
  const show = (hidden: boolean) => { page.hidden = hidden; page.dispatchEvent(new Event("visibilitychange")); };
  return { session, asked, waits, clock, stage, live, show, log };
}
const settled = () => new Promise(resolve => setImmediate(resolve));

test("the camera is live only once its video shows a picture, and stops on closing", async () => {
  const track = new Track(undefined), { session, asked, stage } = stand([track]);
  const start = session.start();
  assert.equal(stage(), "starting");
  await start;
  assert.equal(stage(), "starting");
  session.playing();
  assert.equal(stage(), "live");
  assert.deepEqual((asked[0].video as MediaTrackConstraints).facingMode, { ideal: "environment" });
  session.close();
  assert.deepEqual([track.stopped, session.getState().stream], [1, null]);
});

test("each refusal has its own help, and Try again starts anew", async () => {
  for (const [name, expected] of [["NotAllowedError", "blocked"], ["SecurityError", "blocked"], ["NotFoundError", "none"], ["OverconstrainedError", "none"], ["TypeError", "ended"]] as const) {
    const { session, stage, asked } = stand([name]);
    await session.start();
    assert.equal(stage(), expected, name);
    await session.start();
    session.playing();
    assert.deepEqual([stage(), asked.length], ["live", 2]);
  }
});

test("a phone that cannot start the full size gets one more try without a size", async () => {
  for (const name of ["NotReadableError", "AbortError"]) {
    const { session, stage, asked, waits } = stand([name]);
    await session.start();
    session.playing();
    assert.deepEqual([stage(), waits], ["live", [400]]);
    assert.deepEqual(asked[1], { audio: false, video: { facingMode: { ideal: "environment" } } });
  }
  const { session, stage, asked } = stand(["NotReadableError", "NotReadableError"]);
  await session.start();
  assert.deepEqual([stage(), asked.length], ["busy", 2]);
});

test("an answer that comes after closing is stopped and never shown", async () => {
  const track = new Track(undefined);
  let allow = (_: Track) => {};
  const { session } = stand([new Promise<Track>(resolve => { allow = resolve; })]);
  const start = session.start();
  session.close();
  allow(track);
  await start;
  assert.deepEqual([track.stopped, session.getState().stream], [1, null]);
});

test("closing before the second try asks for nothing more", async () => {
  const { session, asked } = stand(["AbortError"]);
  const start = session.start();
  session.close();
  await start;
  assert.equal(asked.length, 1);
});

test("a hidden page stops the camera, and it starts by itself only within 45 seconds", async () => {
  const { session, stage, live, show, clock, asked } = stand();
  await live();
  const first = session.getState().stream!.getTracks()[0] as unknown as Track;
  show(true);
  assert.deepEqual([stage(), first.stopped], ["paused", 1]);
  clock.now += WAKE_MS;
  show(false);
  await settled();
  session.playing();
  assert.deepEqual([stage(), asked.length], ["live", 2]);
  show(true);
  clock.now += 46_000;
  show(false);
  await settled();
  assert.deepEqual([stage(), asked.length], ["paused", 2], "46 seconds later it waits for a tap");
  session.wake(true);
  await settled();
  session.playing();
  assert.deepEqual([stage(), asked.length], ["live", 3]);
});

test("a page hidden by the question for permission does not cancel the start", async () => {
  let allow = (_: Track) => {};
  const { session, stage, show, asked } = stand([new Promise<Track>(resolve => { allow = resolve; })]);
  const start = session.start();
  show(true);
  assert.equal(stage(), "starting");
  show(false);
  allow(new Track(undefined));
  await start;
  session.playing();
  assert.deepEqual([stage(), asked.length], ["live", 1]);
});

test("permission given while the page is hidden waits for the page", async () => {
  let allow = (_: Track) => {};
  const track = new Track(undefined), { session, stage, show, asked } = stand([new Promise<Track>(resolve => { allow = resolve; })]);
  const start = session.start();
  show(true);
  allow(track);
  await start;
  assert.deepEqual([stage(), track.stopped], ["paused", 1]);
  show(false);
  await settled();
  session.playing();
  assert.deepEqual([stage(), asked.length], ["live", 2]);
});

test("writing pauses it, and coming back to the page while writing does not start it", async () => {
  const { session, stage, live, show, asked } = stand();
  await live();
  session.pause();
  assert.equal(stage(), "paused");
  show(true);
  show(false);
  await settled();
  assert.deepEqual([stage(), asked.length], ["paused", 1]);
  session.wake(false);
  await settled();
  session.playing();
  assert.deepEqual([stage(), asked.length], ["live", 2]);
});

test("a call takes the camera for a moment and gives it back; a camera that is gone needs a tap", async () => {
  const track = new Track(undefined), { session, stage, live, asked } = stand([track]);
  await live();
  track.dispatchEvent(new Event("mute"));
  assert.deepEqual([stage(), track.stopped], ["paused", 0]);
  session.wake(false);
  await settled();
  assert.equal(asked.length, 1, "nothing starts while the phone holds it");
  track.dispatchEvent(new Event("unmute"));
  assert.equal(stage(), "live");
  track.dispatchEvent(new Event("ended"));
  assert.equal(stage(), "ended");
  await session.start();
  session.playing();
  assert.equal(stage(), "live");
});

test("turning around stops the first camera before it asks for the other", async () => {
  const { session, stage, live, asked, log } = stand([], { cameras: 2 });
  await live();
  await settled();
  assert.equal(session.getState().canTurn, true);
  await session.turn();
  session.playing();
  assert.deepEqual(log, ["asked", "stopped", "asked"]);
  assert.deepEqual([stage(), session.getState().side, (asked[1].video as MediaTrackConstraints).facingMode], ["live", "user", { ideal: "user" }]);
});

test("one camera cannot be turned, and one without a light has no light button", async () => {
  for (const torch of [undefined, false, [false]]) {
    const { session, live } = stand([new Track(torch)]);
    await live();
    await settled();
    assert.deepEqual([session.getState().canTurn, session.getState().light], [false, null]);
  }
});

test("the light is asked for alone, and goes away with a camera that refuses it or shows a smaller picture", async () => {
  for (const torch of [true, [true, false]]) {
    const track = new Track(torch), { session, live } = stand([track]);
    await live();
    assert.equal(session.getState().light, false);
    await session.setLight(true);
    assert.equal(session.getState().light, true);
    assert.deepEqual(track.asked, [{ advanced: [{ torch: true }] }]);
    await session.setLight(false);
    assert.equal(session.getState().light, false);
  }
  for (const fault of ["refuses", "shrinks"] as const) {
    const track = Object.assign(new Track(true), { [fault]: true }), { session, live, stage, asked } = stand([track, new Track(true)]);
    await live();
    await session.setLight(true);
    session.playing();
    assert.deepEqual([stage(), session.getState().light, track.stopped, asked.length], ["live", null, 1, 2], fault);
  }
});
