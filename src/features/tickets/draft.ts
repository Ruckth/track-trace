import type { Id } from "@convex/_generated/dataModel";
import type { AnnotationDraftInput, AnnotationUpdateInput, PendingMedia } from "@/lib/types";
import { attachmentName, editedAttachmentName, nameForPreparedAttachment } from "@/lib/attachment-names";
import { dropLocalCopy } from "@/lib/local-copies";
import { withoutPendingAnnotationsForMedia } from "@/lib/pending-annotations";
import { distinguishUploadFiles, submitTicketDraft, type SubmitTicketDeps, type TicketDraft } from "@/lib/ticket-submit";
import { errorCode } from "../../../shared/errors";
import { MEDIA_POLICY } from "../../../shared/ticket-contracts";
import { validateFiles } from "../../../shared/media-policy";

export type ComposerStep = 1 | 2 | 3;
export type SubmitStage = "upload" | "canceling" | "saving" | "confirmed";
export type DraftSnapshot = TicketDraft & {
  progress: number | null; error: unknown; retryLocked?: boolean;
  stage: SubmitStage | null; step: ComposerStep | null; canceled: boolean;
  confirmedId?: Id<"tickets">;
  /** Sending has made no progress for STALL_MS: the connection is gone or the server is slow. */
  stalled?: boolean;
};
type DraftSubmitDeps = Omit<SubmitTicketDeps, "signal" | "onSaving" | "onProgress" | "onRequestConflict" | "onUploadLost" | "createTicket" | "reconciling"> & {
  createTicket: (args: Parameters<SubmitTicketDeps["createTicket"]>[0] & { projectId: Id<"projects"> }) => ReturnType<SubmitTicketDeps["createTicket"]>;
  /** What it is called when nobody wrote a topic. */
  topic?: string;
};
type ImageCrop = { x: number; y: number; width: number; height: number };
type Resources = {
  prepareImage?: (file: File) => Promise<File>;
  /** Starts preparing a photo while the person is still writing; submitting picks up the same work. */
  warmImage?: (file: File) => Promise<unknown> | void;
  createURL: (file: File) => string; revokeURL: (url: string) => void; requestKey: () => string; now: () => number;
};

export function draftHasContent(
  snapshot: Pick<DraftSnapshot, "title" | "description" | "routingClassification" | "items" | "annotations">,
): boolean {
  const { title, description, routingClassification, items, annotations } = snapshot;
  return Boolean(title || description || routingClassification || items.length || annotations.length);
}

export function isDraftSubmitting(snapshot: Pick<DraftSnapshot, "stage">): boolean {
  return snapshot.stage !== null && snapshot.stage !== "confirmed";
}

/** Shorter waits need no words. */
export const STALL_MS = 8_000;

const optimizeImage = async (file: File) => (await import("@/lib/optimize-image")).optimizeBrowserImage(file);

/** A component-scoped, Project-bound owner. Disposal never deletes provider files. */
export class DisposableTicketDraft {
  private state: DraftSnapshot;
  private listeners = new Set<() => void>();
  private controller: AbortController | null = null;
  private submission: Promise<boolean> | null = null;
  private disposed = false;
  private stall?: ReturnType<typeof setTimeout>;
  private retry?: { draft: TicketDraft; mediaEnabled?: boolean };
  /** Files of a send that lost its connection, and what was made of them. The same files go on where they stopped. */
  private lost?: { from: PendingMedia[]; items: PendingMedia[] };
  private reviewedFiles = new WeakSet<File>();
  get lastSubmittedId() { return this.state.confirmedId; }
  constructor(readonly projectId: Id<"projects">, private resources: Resources = {
    prepareImage: optimizeImage,
    warmImage: optimizeImage,
    createURL: file => URL.createObjectURL(file), revokeURL: url => { dropLocalCopy(url); URL.revokeObjectURL(url); },
    requestKey: () => crypto.randomUUID(), now: () => Date.now(),
  }) {
    this.state = this.empty();
  }
  private empty(): DraftSnapshot {
    return { title: "", description: "", routingClassification: undefined, items: [], annotations: [], idempotencyKey: this.resources.requestKey(), progress: null, error: null, retryLocked: false, stage: null, step: null, canceled: false, confirmedId: undefined, stalled: false };
  }
  getSnapshot = () => this.state;
  hasContent = () => draftHasContent(this.state);
  isSubmitting = () => isDraftSubmitting(this.state);
  isStalled = () => Boolean(this.state.stalled);
  /** It is on its way, or goes again exactly as it was. */
  isLocked = () => isDraftSubmitting(this.state) || Boolean(this.state.retryLocked);
  setStep = (step: ComposerStep | null) => this.change({ step });
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private change(patch: Partial<DraftSnapshot>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch };
    this.listeners.forEach(listener => listener());
  }
  /** Every sign of progress starts the wait again. */
  private watchForStall() {
    clearTimeout(this.stall);
    if (this.state.stalled) this.change({ stalled: false });
    this.stall = setTimeout(() => this.change({ stalled: true }), STALL_MS);
  }
  private canEdit() { return !this.disposed && !this.controller && !this.retry && this.state.stage !== "confirmed"; }
  setTitle = (title: string) => { if (this.canEdit()) this.change({ title }); };
  setDescription = (description: string) => { if (this.canEdit()) this.change({ description }); };
  /** Words kept from before a reload. With the id of a try that had no answer yet, sending again is that same request. */
  restore = (description: string, requestId?: string) => {
    if (!this.canEdit()) return;
    if (!requestId) { this.change({ description }); return; }
    this.retry = { draft: { title: "", description, idempotencyKey: requestId, items: [], annotations: [] }, mediaEnabled: false };
    this.change({ description, idempotencyKey: requestId, retryLocked: true });
  };
  setRoutingClassification = (routingClassification: TicketDraft["routingClassification"]) => {
    if (this.canEdit()) this.change({ routingClassification });
  };
  setError = (error: unknown) => this.change({ error });
  addFiles = (files: File[]) => {
    if (!this.canEdit()) return;
    const added = files.map(file => ({ id: this.resources.requestKey(), file, previewUrl: this.resources.createURL(file), isVideo: file.type.startsWith("video/") }));
    this.change({ items: [...this.state.items, ...added] });
    for (const item of added) if (!item.isVideo) void this.warm(item);
  };
  /** This browser may not open a kind of picture, such as HEIC. It says so now, not after Send. */
  private async warm(item: PendingMedia) {
    try { await this.resources.warmImage?.(item.file); }
    catch (error) {
      // Any other failure may pass, so it is reported only when the photo is sent.
      if (!/^IMAGE_(FORMAT|ANIMATION)_UNSUPPORTED$/.test(errorCode(error) ?? "") || !this.canEdit() || !this.state.items.includes(item)) return;
      this.remove(item);
      this.change({ error });
    }
  }
  renameAttachment = (id: string, input?: string) => {
    if (!this.canEdit()) return;
    const item = this.state.items.find(item => item.id === id);
    if (!item) return;
    const name = input === undefined ? item.file.name : editedAttachmentName(input, item.file.name);
    if (name === null || name === attachmentName(item)) return;
    const replacement = { ...item, name: name === item.file.name ? undefined : name };
    this.change({ items: this.state.items.map(candidate => candidate === item ? replacement : candidate) });
  };
  reorder = (items: PendingMedia[]) => {
    if (!this.canEdit() || items.length !== this.state.items.length || new Set(items.map(item => item.id)).size !== items.length) return;
    const owned = new Map(this.state.items.map(item => [item.id, item]));
    if (items.every(item => owned.get(item.id) === item)) this.change({ items });
  };
  remove = (item: PendingMedia) => {
    if (!this.canEdit() || !this.state.items.includes(item)) return;
    this.resources.revokeURL(item.previewUrl);
    this.change({ items: this.state.items.filter(candidate => candidate !== item), annotations: withoutPendingAnnotationsForMedia(this.state.annotations, item.id) });
  };
  applyImageEdit = (expected: PendingMedia, file: File, { x, y, width, height }: ImageCrop): boolean => {
    if (!this.canEdit() || expected.isVideo || !this.state.items.includes(expected)) return false;
    if (!["image/png", "image/jpeg"].includes(file.type) || file.size <= 0 || file.size > MEDIA_POLICY.image.maxBytes) return false;
    const epsilon = Number.EPSILON * 4;
    if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0
      || x + width > 1 + epsilon || y + height > 1 + epsilon) return false;

    const annotations = [];
    for (const annotation of this.state.annotations) {
      if (annotation.mediaId !== expected.id || annotation.kind !== "point") {
        annotations.push(annotation);
        continue;
      }
      const { x: pinX, y: pinY } = annotation;
      if (pinX === undefined || pinY === undefined || !Number.isFinite(pinX) || !Number.isFinite(pinY)
        || pinX < x - epsilon || pinX > x + width + epsilon
        || pinY < y - epsilon || pinY > y + height + epsilon) return false;
      annotations.push({
        ...annotation,
        x: Math.min(1, Math.max(0, (pinX - x) / width)),
        y: Math.min(1, Math.max(0, (pinY - y) / height)),
      });
    }
    const extension = file.type === "image/png" ? "png" : "jpg";
    const reviewed = new File([file], `image-${this.resources.requestKey()}.${extension}`, { type: file.type });
    const previewUrl = this.resources.createURL(reviewed);
    this.reviewedFiles.add(reviewed);
    const name = expected.name === undefined ? undefined : nameForPreparedAttachment(expected, reviewed);
    const replacement = { ...expected, file: reviewed, previewUrl, name };
    this.change({ items: this.state.items.map(item => item === expected ? replacement : item), annotations });
    this.resources.revokeURL(expected.previewUrl);
    return true;
  };
  addAnnotation = async (input: AnnotationDraftInput) => {
    if (!this.canEdit()) return false;
    const item = this.state.items[input.mediaIndex];
    if (!item) throw new Error("MEDIA_UNAVAILABLE");
    this.change({ annotations: [...this.state.annotations, { ...input, id: this.resources.requestKey(), mediaId: item.id, text: input.text.trim(), createdAt: this.resources.now() }] });
    return true;
  };
  updateAnnotation = async ({ annotationId, ...input }: AnnotationUpdateInput) => {
    if (this.canEdit()) this.change({ annotations: this.state.annotations.map(annotation => annotation.id === annotationId ? { ...annotation, ...input, text: input.text?.trim() ?? annotation.text } : annotation) });
  };
  deleteAnnotation = async (id: string) => {
    if (this.canEdit()) this.change({ annotations: this.state.annotations.filter(annotation => annotation.id !== id) });
  };
  /** What is in it goes on in a draft of its own, and this one is empty for the next words. */
  split = () => {
    if (!this.canEdit()) return undefined;
    const part = new DisposableTicketDraft(this.projectId, this.resources);
    part.state = { ...this.state, error: null };
    part.lost = this.lost;
    part.reviewedFiles = this.reviewedFiles;
    this.lost = undefined;
    this.reviewedFiles = new WeakSet();
    this.change(this.empty());
    return part;
  };
  /** Takes everything back from another draft, before what is in this one. Its upload stops. */
  merge = (part: DisposableTicketDraft) => {
    if (!this.canEdit() || part.disposed) return false;
    const { items, annotations, description } = part.state;
    for (const { file } of items) if (part.reviewedFiles.has(file)) this.reviewedFiles.add(file);
    // The files are here now, so the other one does not free them.
    part.state = { ...part.state, items: [], annotations: [] };
    part.dispose();
    this.change({ items: [...items, ...this.state.items], annotations: [...annotations, ...this.state.annotations], description: [description, this.state.description].filter(Boolean).join("\n") });
    return true;
  };
  private release() {
    if (this.controller && !this.controller.signal.aborted) this.controller.abort();
    this.controller = null;
    this.retry = this.lost = undefined;
    for (const item of this.state.items) this.resources.revokeURL(item.previewUrl);
    this.state = { ...this.state, items: [], annotations: [] };
  }
  dispose = () => {
    if (this.disposed) return;
    this.release();
    clearTimeout(this.stall);
    this.disposed = true;
  };
  discard = () => {
    if (this.disposed || this.controller) return;
    this.release();
    this.change(this.empty());
  };
  cancel = () => {
    if (!this.controller || this.state.stage !== "upload" || this.controller.signal.aborted) return;
    this.change({ stage: "canceling" });
    this.controller.abort();
  };
  cancelAndSettle = async () => {
    this.cancel();
    // submit records failures on the draft. Wait for its guarded cleanup, too, but not for a connection that is gone.
    let stop = () => {};
    const stalled = new Promise<void>(resolve => {
      const check = () => { if (this.state.stalled) resolve(); };
      stop = this.subscribe(check);
      check();
    });
    await Promise.race([this.submission?.catch(() => {}), stalled]).finally(() => stop());
  };
  async submit(deps: DraftSubmitDeps) {
    if (this.disposed || this.controller || this.state.stage === "confirmed") return false;
    const controller = new AbortController();
    this.controller = controller;
    const submission = this.runSubmission(deps, controller);
    this.submission = submission;
    try { return await submission; }
    finally { if (this.submission === submission) this.submission = null; }
  }
  private async runSubmission(deps: DraftSubmitDeps, controller: AbortController) {
    const previous = this.retry;
    let prepared = previous;
    const lost = this.lost;
    this.lost = undefined;
    const goesOn = lost?.from.length === this.state.items.length && this.state.items.every((item, index) => item === lost.from[index]);
    // Other files than before cannot use the same upload.
    if (lost && !goesOn) this.change({ idempotencyKey: this.resources.requestKey() });
    const draft = this.state;
    this.change({ stage: draft.items.length ? "upload" : "saving", progress: null, error: null, canceled: false });
    this.watchForStall();
    try {
      if (!prepared) {
        if (deps.mediaEnabled === false && (draft.items.length || draft.annotations.length)) throw new Error("PILOT_MEDIA_DISABLED");
        const items = goesOn ? [...lost!.items] : [];
        for (const item of goesOn ? [] : draft.items) {
          const prepare = !item.isVideo && !this.reviewedFiles.has(item.file) && this.resources.prepareImage;
          const file = prepare ? await prepare(item.file) : item.file;
          controller.signal.throwIfAborted();
          if (!item.isVideo && file.size > MEDIA_POLICY.image.maxBytes) throw new Error("IMAGE_TOO_LARGE");
          const name = nameForPreparedAttachment(item, file);
          const uploadFile = name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
          items.push({ ...item, file: uploadFile });
        }
        controller.signal.throwIfAborted();
        validateFiles(items.map(item => item.file));
        prepared = {
          mediaEnabled: deps.mediaEnabled,
          draft: {
            title: draft.title.trim() ? draft.title : deps.topic ?? "",
            description: draft.description,
            routingClassification: draft.routingClassification && { ...draft.routingClassification },
            idempotencyKey: draft.idempotencyKey,
            items: distinguishUploadFiles(items),
            annotations: draft.annotations.map(annotation => ({ ...annotation })),
          },
        };
      }
      this.retry = prepared;
      const created = await submitTicketDraft({
        ...deps,
        mediaEnabled: prepared.mediaEnabled,
        reconciling: !!previous,
        createTicket: args => deps.createTicket({ ...args, projectId: this.projectId }),
        signal: controller.signal,
        onSaving: () => {
          if (this.controller !== controller) return;
          this.change({ stage: "saving", progress: null });
          this.watchForStall();
        },
        onProgress: progress => {
          if (this.controller !== controller || this.state.stage !== "upload" || progress === this.state.progress) return;
          this.change({ progress });
          this.watchForStall();
        },
        onRequestConflict: () => {
          if (this.controller !== controller) return;
          this.retry = undefined;
          this.change({ idempotencyKey: this.resources.requestKey(), retryLocked: false });
        },
        onUploadLost: () => {
          if (this.controller !== controller) return;
          this.lost = { from: draft.items, items: prepared!.draft.items };
          this.retry = undefined;
          this.change({ retryLocked: false });
        },
      }, prepared.draft);
      if (this.disposed || this.controller !== controller) return false;
      const confirmedId = created || undefined;
      this.release();
      this.change({ ...this.empty(), confirmedId, stage: confirmedId ? "confirmed" : null });
      return true;
    } catch (error) {
      if (this.controller === controller) {
        const canceled = this.state.stage === "canceling";
        this.change({ error: canceled && !this.retry ? null : error, retryLocked: !!this.retry, canceled });
      }
      return false;
    } finally {
      if (this.controller === controller) {
        if (!controller.signal.aborted) controller.abort();
        this.controller = null;
        clearTimeout(this.stall);
        this.change({ stage: null, progress: null, stalled: false });
      }
    }
  }
}
