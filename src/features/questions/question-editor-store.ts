/**
 * One open draft: its text, and saving it. Saves run one at a time, so each
 * carries the revision the last one returned. A conflict stops saving and keeps
 * the writer's text until they choose what to do with it.
 */
import { errorCode } from "../../../shared/errors";
import { editorReducer, isBlank, savePayload, type EditorAction, type EditorContent } from "./question-editor-model";

export type SaveArgs<Id extends string> = ReturnType<typeof savePayload> & { id?: Id; expectedRevision?: number; requestId: string };
export type SavedDraft<Id extends string> = { id: Id; revision: number };
export type DraftStatus = "idle" | "dirty" | "saving" | "saved" | "error" | "conflict";
export type DraftState<Id extends string> = { content: EditorContent; saved?: SavedDraft<Id>; status: DraftStatus; error?: unknown };

export class QuestionDraftStore<Id extends string = string> {
  private state: DraftState<Id>;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private queue: Promise<unknown> = Promise.resolve();
  private stopped = false;
  private savedKey: string | undefined;
  private requestId: string;
  /** The first save exactly as sent, so a retry after an unknown outcome replays it. */
  private create: SaveArgs<Id> | undefined;

  constructor(private options: {
    save: (args: SaveArgs<Id>) => Promise<{ id: Id; revision: number; state: string }>;
    content: EditorContent; saved?: SavedDraft<Id>; delay?: number; requestKey?: () => string;
  }) {
    this.state = { content: options.content, saved: options.saved, status: options.saved ? "saved" : "idle" };
    this.savedKey = options.saved && this.key(options.content);
    this.requestId = this.newRequestId();
  }

  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  dispatch = (action: EditorAction) => {
    const content = editorReducer(this.state.content, action);
    if (content === this.state.content) return;
    this.change({ content, status: this.state.status === "conflict" ? "conflict" : "dirty" });
    this.schedule();
  };

  /** Saves what is there now. Resolves false when something could not be saved. */
  flush = (): Promise<boolean> => {
    clearTimeout(this.timer);
    const result = this.queue.then(() => this.drain());
    this.queue = result;
    return result;
  };

  /** For deleting: no further saves, and the one in flight has settled. */
  stop = async () => {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.queue;
  };
  resume = () => { this.stopped = false; };

  markConflict = () => this.change({ status: "conflict" });

  /** Takes the saved version in place of the writer's text. */
  load = (content: EditorContent, saved: SavedDraft<Id>) => {
    clearTimeout(this.timer);
    this.savedKey = this.key(content);
    this.change({ content, saved, status: "saved", error: undefined });
  };

  /** Keeps the writer's text as another draft and leaves the other one alone. */
  saveAsNew = () => {
    this.create = undefined;
    this.savedKey = undefined;
    this.requestId = this.newRequestId();
    this.change({ saved: undefined, status: "dirty", error: undefined });
    return this.flush();
  };

  private newRequestId() { return (this.options.requestKey ?? (() => crypto.randomUUID()))(); }
  private key(content: EditorContent) {
    try { return JSON.stringify(savePayload(content)); }
    catch { return undefined; }
  }
  private change(patch: Partial<DraftState<Id>>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  private schedule() {
    clearTimeout(this.timer);
    if (this.stopped || this.state.status === "conflict") return;
    this.timer = setTimeout(() => { void this.flush(); }, this.options.delay ?? 700);
  }

  private async drain(): Promise<boolean> {
    for (;;) {
      if (this.stopped || this.state.status === "conflict") return false;
      const { content, saved } = this.state;
      if (!saved && !this.create && isBlank(content)) {
        if (this.state.status !== "idle") this.change({ status: "idle", error: undefined });
        return true;
      }
      try {
        const payload = savePayload(content);
        if (saved && JSON.stringify(payload) === this.savedKey) {
          if (this.state.status !== "saved") this.change({ status: "saved", error: undefined });
          return true;
        }
        const args: SaveArgs<Id> = saved ? { ...payload, id: saved.id, expectedRevision: saved.revision, requestId: this.requestId }
          : this.create ??= { ...payload, requestId: this.requestId };
        this.change({ status: "saving", error: undefined });
        const result = await this.options.save(args);
        const { title, questions, neededBy } = args;
        this.savedKey = JSON.stringify({ title, questions, ...(neededBy === undefined ? {} : { neededBy }) });
        this.create = undefined;
        this.change({ saved: { id: result.id, revision: result.revision }, status: result.state === "draft" ? "dirty" : "conflict" });
      } catch (error) {
        const code = errorCode(error);
        // A named refusal wrote nothing; an unknown failure may have, so keep the first save as it was.
        if (code && !this.state.saved) {
          this.create = undefined;
          if (code === "REQUEST_ID_CONFLICT") this.requestId = this.newRequestId();
        }
        const conflict = code === "ASK_CONFLICT" || (code === "ASK_UNAVAILABLE" && !!this.state.saved);
        this.change({ status: conflict ? "conflict" : "error", error });
        return false;
      }
    }
  }
}
