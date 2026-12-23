import { useEffect, useState } from "react";

/** Long enough to notice a mistake, short enough that nobody waits for it. */
export const HOLD_MS = 5_000;
/** The longest a second click still counts as one double click. */
export const DOUBLE_CLICK_MS = 500;

/** Everything that waits or runs now, whichever screen it came from. */
const active = new Set<HeldAction>();
/** How many did not go so far, whether they failed or said so with `false`. */
let missed = 0;
/**
 * For signing out: what still waits needs the session, also what was started meanwhile.
 * True when all of it went.
 */
export async function finishHeldActions() {
  const before = missed;
  while (active.size) await Promise.allSettled([...active].map(held => held.now()));
  return missed === before;
}

/**
 * An action nobody can take back once it has run, such as a message a customer reads.
 * It waits a moment first, so it can still be stopped.
 */
export class HeldAction {
  private action?: () => Promise<unknown>;
  private running?: Promise<unknown>;
  private name?: string;
  private until?: number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private listeners = new Set<() => void>();

  /** When it will run, or undefined while nothing waits. */
  getUntil = () => this.until;
  /** It waits, or it has started and is not done, such as a reply whose files still upload. */
  isActive = () => active.has(this);
  /** What the last one was, for a screen that comes back to it. */
  getName = () => this.name;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** `mustRun` is for a message someone sent: closing the page asks first, and hiding it runs the action. */
  start = (action: () => Promise<unknown>, { wait = HOLD_MS, mustRun = true, name }: { wait?: number; mustRun?: boolean; name?: string } = {}) => {
    if (this.isActive()) return;
    active.add(this);
    this.action = action;
    this.name = name;
    this.timer = setTimeout(() => { void this.now(); }, wait);
    if (mustRun) {
      globalThis.window?.addEventListener("beforeunload", this.warn);
      globalThis.document?.addEventListener("visibilitychange", this.hide);
    }
    this.set(Date.now() + wait);
  };
  /** It never runs. */
  stop = () => {
    if (!this.action) return;
    this.release();
    this.end();
    this.set(undefined);
  };
  /** Runs it without the rest of the wait. Resolves with its result, also when it had started already. */
  now = (): Promise<unknown> => {
    const { action } = this;
    if (!action) return this.running ?? Promise.resolve();
    this.release();
    const running = this.running = action();
    this.set(undefined);
    const end = (went: unknown) => {
      if (went === false) missed++;
      this.running = undefined;
      this.end();
      this.set(undefined);
    };
    running.then(end, () => end(false));
    return running;
  };

  private release() {
    clearTimeout(this.timer);
    globalThis.document?.removeEventListener("visibilitychange", this.hide);
    this.action = undefined;
  }
  /** Closing the page asks until here: files may still upload long after the wait. */
  private end() {
    globalThis.window?.removeEventListener("beforeunload", this.warn);
    active.delete(this);
  }

  // Its own function, so one action that ends does not stop the warning of another.
  private warn = (event: BeforeUnloadEvent) => event.preventDefault();
  /** A phone may drop a page it left, and the action with it. */
  private hide = () => { if (document.visibilityState === "hidden") void this.now(); };
  private set(until: number | undefined) {
    this.until = until;
    this.listeners.forEach(listener => listener());
  }
}

export function useSecondsLeft(until: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  return Math.max(1, Math.ceil((until - now) / 1000));
}
