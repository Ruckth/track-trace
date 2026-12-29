import { repliesAreOver } from "@/lib/kept-words";

/** A reload keeps words but not files, so a computer asks before it leaves the page. */
export class AskToStay {
  private on = false;
  set = (on: boolean) => {
    if (on === this.on) return;
    this.on = on;
    globalThis.window?.[on ? "addEventListener" : "removeEventListener"]("beforeunload", this.warn);
  };
  private warn = (event: Event) => { if (!repliesAreOver()) event.preventDefault(); };
}
