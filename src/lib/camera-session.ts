import { cameraProblem, cameraVideo, stopCameraStream, type CameraProblem, type CameraProvider, type CameraSide } from "./camera";

export type CameraStage = "starting" | "live" | "paused" | CameraProblem;
export type CameraState = {
  stage: CameraStage; side: CameraSide; stream: MediaStream | null;
  /** Goes up with every start. An answer from an older one is stopped, never shown. */
  run: number;
  /** null: this camera has no light. */
  light: boolean | null; canTurn: boolean;
};

/** An iPhone asks for permission again when a page starts the camera by itself more than a minute later. After a tap it does not. */
export const WAKE_MS = 45_000;
/** A phone that cannot start the full size gets one more try without a size. */
const RETRY_MS = 400;

type Page = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;
type Deps = { provider: CameraProvider; page: Page; now: () => number; wait: (ms: number) => Promise<unknown> };

const area = ({ width = 0, height = 0 }: MediaTrackSettings) => width * height;
/** Browsers say `true`, or the list of what can be chosen. */
function hasLight(track: MediaStreamTrack) {
  const torch: unknown = (track.getCapabilities?.() as { torch?: unknown } | undefined)?.torch;
  return Array.isArray(torch) ? torch.includes(true) : torch === true;
}

/**
 * Decides when the camera runs. "Paused" means that it is off, or that the phone took it for a moment.
 * It rests while the page is hidden and while somebody writes, and starts by itself only soon after.
 */
export class CameraSession {
  private readonly deps: Deps;
  private state: CameraState = { stage: "starting", side: "environment", stream: null, run: 0, light: null, canTurn: false };
  private listeners = new Set<() => void>();
  private restedAt = 0;
  /** Somebody asked for the rest, so coming back to the page does not end it. */
  private held = false;
  private noLight = false;

  constructor(deps: Partial<Deps> = {}) {
    this.deps = {
      provider: deps.provider ?? navigator.mediaDevices,
      page: deps.page ?? document,
      now: deps.now ?? (() => Date.now()),
      wait: deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms))),
    };
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private change(patch: Partial<CameraState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private drop() {
    stopCameraStream(this.state.stream);
    return this.state.run + 1;
  }
  private rest() {
    this.restedAt = this.deps.now();
    this.change({ run: this.drop(), stage: "paused", stream: null, light: null });
  }
  private watch = () => {
    if (this.deps.page.hidden) {
      // The question for permission can hide the page too, so a start that waits for it goes on.
      if (this.state.stream) this.rest();
    } else if (!this.held) this.wake(false);
  };

  /** Stops the camera that ran before, because many phones cannot run two. */
  start = async (side: CameraSide = this.state.side) => {
    const run = this.drop();
    this.held = false;
    this.deps.page.addEventListener("visibilitychange", this.watch);
    this.change({ stage: "starting", side, stream: null, run, light: null });
    try {
      const stream = await this.ask(side, run);
      if (!stream) return;
      if (run !== this.state.run) { stopCameraStream(stream); return; }
      if (this.deps.page.hidden) { stopCameraStream(stream); this.rest(); return; }
      const track = stream.getVideoTracks()[0];
      track?.addEventListener("ended", () => { if (run === this.state.run) this.change({ run: this.drop(), stage: "ended", stream: null, light: null }); });
      track?.addEventListener("mute", () => { if (run === this.state.run && this.state.stage === "live") { this.restedAt = this.deps.now(); this.change({ stage: "paused" }); } });
      track?.addEventListener("unmute", () => { if (run === this.state.run && this.state.stage === "paused") this.change({ stage: "live" }); });
      this.change({ stream });
    } catch (error) {
      if (run === this.state.run) this.change({ stage: cameraProblem(error), stream: null });
    }
  };
  private async ask(side: CameraSide, run: number) {
    const { provider, wait } = this.deps;
    try {
      return await provider.getUserMedia({ audio: false, video: cameraVideo(side) });
    } catch (error) {
      if (cameraProblem(error) !== "busy") throw error;
      await wait(RETRY_MS);
      return run === this.state.run ? provider.getUserMedia({ audio: false, video: cameraVideo(side, false) }) : null;
    }
  }

  /** The video shows its first frame. */
  playing = () => {
    const { stage, stream, run } = this.state;
    const track = stream?.getVideoTracks()[0];
    if (stage !== "starting" || !track) return;
    this.change({ stage: "live", light: !this.noLight && hasLight(track) ? false : null });
    // Browsers name the cameras only after they gave one.
    void this.deps.provider.enumerateDevices?.().then(devices => {
      if (run === this.state.run) this.change({ canTurn: devices.filter(device => device.kind === "videoinput").length > 1 });
    }, () => undefined);
  };

  /** While somebody writes, or looks at something that lies over the camera. */
  pause = () => { if (this.state.stage === "starting" || this.state.stream) this.rest(); this.held = true; };
  wake = (tapped: boolean) => {
    this.held = false;
    if (this.state.stage === "paused" && (tapped || !this.state.stream && this.deps.now() - this.restedAt <= WAKE_MS)) void this.start();
  };
  turn = () => this.start(this.state.side === "environment" ? "user" : "environment");

  /** The finished promise tells whether the light is on. What the camera says about itself is old on some iPhones. */
  setLight = async (on: boolean) => {
    const { stream, light, run, stage } = this.state;
    const track = stream?.getVideoTracks()[0];
    if (!track || light === null || stage !== "live") return;
    const before = area(track.getSettings());
    try {
      // Alone: Chrome refuses a light together with a size.
      await track.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] });
      if (run !== this.state.run) return;
      if (area(track.getSettings()) < before) throw new Error("The picture became smaller");
      this.change({ light: on });
    } catch {
      if (run !== this.state.run) return;
      this.noLight = true;
      await this.start();
    }
  };

  close = () => {
    this.deps.page.removeEventListener("visibilitychange", this.watch);
    this.change({ run: this.drop(), stage: "starting", stream: null, light: null });
  };
}
