import type { TicketRoutingClassification } from "../../shared/ticket-routing";
/**
 * The single submit pipeline for new tickets, shared by the staff composer and
 * the customer composer.
 *
 * With files, an intent is claimed first (idempotently), they upload against that
 * intent, and only then is the Ticket created. Unknown writes are
 * reconciled with the same input; only definitive rejections queue cleanup.
 */

import type { Id } from "@convex/_generated/dataModel";
import type { PendingMedia } from "@/lib/types";
import { pendingAnnotationsForCreate, type CreateAnnotationInput, type PendingAnnotation } from "@/lib/pending-annotations";
import type { sendMedia } from "@/lib/send-media";
import { definitiveUploadRejection, reconcileUploadWrite } from "../../shared/upload-receipt";
import { splitAttachmentName } from "@/lib/attachment-names";
import { MEDIA_POLICY } from "../../shared/ticket-contracts";
import { fileSignature } from "../../shared/media-policy";
import { errorCode } from "../../shared/errors";
import type { MediaTarget, StoredMedia } from "../../shared/send-media";

type UploadIntentHandle = {
  intentId: Id<"uploadIntents">;
  secret: string;
  ticketId?: Id<"tickets"> | undefined;
  resumed: boolean;
  files: MediaTarget[];
};

export type TicketDraft = {
  title: string;
  description: string;
  routingClassification?: TicketRoutingClassification;
  items: PendingMedia[];
  annotations: PendingAnnotation[];
  /** Stable per-draft key so a retried submit reuses the same intent. */
  idempotencyKey: string;
};

export type SubmitTicketDeps = {
  mediaEnabled?: boolean;
  createUploadIntent: (args: {
    idempotencyKey: string;
    files: Array<{ name: string; size: number; type: string }>;
  }) => Promise<UploadIntentHandle>;
  /** Queues guarded cleanup; its answer does not claim the files are gone. */
  cancelUploadIntent: (args: { intentId: Id<"uploadIntents">; secret: string }) => Promise<{ state: "queued" | "completed" | "failed" }>;
  createTicket: (args: {
    requestId: string;
    title: string;
    description: string;
    routingClassification?: TicketRoutingClassification;
    media: StoredMedia[];
    annotations: CreateAnnotationInput[];
    uploadIntentId?: Id<"uploadIntents">;
    uploadIntentSecret?: string;
  }) => Promise<Id<"tickets"> | void>;
  /** Injectable at the upload boundary so the zero-media path is regression tested. */
  uploadMedia?: typeof sendMedia;
  onProgress?: (percent: number) => void;
  onSaving?: () => void;
  signal?: AbortSignal;
  /** A previous attempt may have written against this request key. */
  reconciling?: boolean;
  /** Override the new-Ticket error codes when submitting to a different mutation. */
  noReceiptErrors?: ReadonlySet<string>;
  /** Reports a cleanup failure without masking the original error. */
  onCleanupError?: (error: unknown) => void;
  onRequestConflict?: () => void;
  /** The line was gone before anything was created. What arrived stays, so sending the same files under the same key goes on from there. */
  onUploadLost?: () => void;
};

/** A cancel waits in line while the phone has no connection. It still arrives later, so nobody waits for it. */
const CANCEL_MS = 3_000;

/** The person stops waiting at once; the work itself may still finish. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** Give every ambiguous slot its own upload signature before declaring an intent. */
export function distinguishUploadFiles(items: PendingMedia[]): PendingMedia[] {
  const counts = new Map<string, number>();
  for (const { file } of items) {
    const signature = fileSignature(file);
    counts.set(signature, (counts.get(signature) ?? 0) + 1);
  }
  const used = new Set(counts.keys());
  return items.map((item, index) => {
    const { file } = item;
    if (counts.get(fileSignature(file)) === 1) return item;
    const { stem, extension } = item.name ? splitAttachmentName(file.name)
      : { stem: "", extension: file.name.match(/\.[a-z0-9]{1,10}$/i)?.[0] ?? "" };
    let revision = 0;
    let name: string;
    let signature: string;
    do {
      const suffix = `-${index + 1}-${++revision}`;
      const available = MEDIA_POLICY.maxFileNameLength - suffix.length;
      const retainedExtension = extension.length < available ? extension : "";
      const shortened = (stem || "attachment").slice(0, available - retainedExtension.length).replace(/[\uD800-\uDBFF]$/, "");
      name = (shortened || "a") + suffix + retainedExtension;
      signature = fileSignature({ name, size: file.size, type: file.type });
    } while (used.has(signature));
    used.add(signature);
    return { ...item, file: new File([file], name, { type: file.type, lastModified: file.lastModified }) };
  });
}

// createTicket emits these only on the new-Ticket path after receipt lookup.
const createErrorsWithoutReceipt = new Set([
  "REQUIRED_TICKET", "TITLE_TOO_LONG", "DESCRIPTION_TOO_LONG", "UNKNOWN_ROUTING_CODE",
  "COMMENT_TEXT_REQUIRED", "COMMENT_TOO_LONG", "INVALID_MEDIA_INDEX", "INVALID_ANNOTATION_KIND",
  "INVALID_ANNOTATION_POSITION", "INVALID_ANNOTATION_TIME", "INVALID_COMMENT_LABEL", "ANNOTATION_LIMIT_EXCEEDED",
  "IMAGE_VIDEO_ONLY", "MEDIA_LIMIT_EXCEEDED", "IMAGE_TOO_LARGE", "VIDEO_TOO_LARGE", "INVALID_FILE_METADATA",
  "INVALID_MEDIA_REFERENCE", "UPLOAD_INCOMPLETE", "TICKET_UNAVAILABLE",
]);

export async function submitTicketDraft(deps: SubmitTicketDeps, draft: TicketDraft) {
  let activeIntent: { intentId: Id<"uploadIntents">; secret: string } | null = null;
  let asked: Promise<UploadIntentHandle> | undefined;
  let creating = false;
  // Until a create is sent under this request key, no Ticket can exist for it.
  let maybeWritten = Boolean(deps.reconciling);
  try {
    deps.signal?.throwIfAborted();
    const startSaving = () => {
      deps.signal?.throwIfAborted();
      creating = maybeWritten = true;
      deps.onSaving?.();
    };
    const words = !draft.items.length && !draft.annotations.length;
    if (deps.mediaEnabled === false && !words) throw new Error("PILOT_MEDIA_DISABLED");
    // Words alone need no permission to upload, which would cost a round trip.
    if (words) {
      startSaving();
      return await reconcileUploadWrite(() => deps.createTicket({
        requestId: draft.idempotencyKey, title: draft.title,
        description: draft.description, media: [], annotations: [],
        ...(draft.routingClassification ? { routingClassification: draft.routingClassification } : {}),
      }));
    }
    const items = distinguishUploadFiles(draft.items);
    // Only somebody who sends files loads the code for it, and it does not wait for the server.
    const sender = import("@/lib/send-media");
    sender.catch(() => undefined);
    asked = reconcileUploadWrite(() => deps.createUploadIntent({
      idempotencyKey: draft.idempotencyKey,
      files: items.map((item) => ({
        name: item.file.name,
        size: item.file.size,
        type: item.file.type,
      })),
    }));
    const intent = await untilAborted(asked, deps.signal);
    // An attached intent supplies the original media for receipt validation;
    // it cannot bypass comparison of the original create input.
    if (intent.ticketId) maybeWritten = true;
    else activeIntent = { intentId: intent.intentId, secret: intent.secret };
    deps.signal?.throwIfAborted();
    const { mediaTargets, sendMedia: send } = await sender;
    const targets = mediaTargets(items.map(item => item.file), intent.files);
    const media = await (deps.uploadMedia ?? send)(items.map(({ file }, index) => ({ file, target: targets[index] })), {
      resumed: intent.resumed, signal: deps.signal, onProgress: deps.onProgress,
    });
    startSaving();
    const created = await reconcileUploadWrite(() => deps.createTicket({
      requestId: draft.idempotencyKey,
      title: draft.title,
      description: draft.description,
      ...(draft.routingClassification ? { routingClassification: draft.routingClassification } : {}),
      media,
      annotations: pendingAnnotationsForCreate(draft.items, draft.annotations),
      uploadIntentId: intent.intentId,
      uploadIntentSecret: intent.secret,
    }));
    activeIntent = null;
    return created;
  } catch (error) {
    const code = errorCode(error);
    // An earlier write stays uncertain until the server reaches its receipt check.
    const resolvedRetry = creating && code !== undefined
      && (code === "REQUEST_ID_CONFLICT" || (deps.noReceiptErrors ?? createErrorsWithoutReceipt).has(code));
    const rejected = definitiveUploadRejection(error) && (!deps.reconciling || resolvedRetry);
    const failedBeforeCreate = !maybeWritten && !rejected && !deps.signal?.aborted;
    // Nobody said no; only the line was gone, or the right to send ended.
    const lost = failedBeforeCreate && (!code || /_UNKNOWN$|^UPLOAD_NOT_ALLOWED$/.test(code));
    // Nothing was created, so the draft may change and gets a new key. A cancel that does not
    // arrive leaves an intent no Ticket can use; the server reserves its files when it expires.
    if (lost) deps.onUploadLost?.();
    else if (rejected || !maybeWritten) deps.onRequestConflict?.();
    // Cancelled while the server was still asked: its answer is on its way, and nobody uses it then.
    const unused = activeIntent ? Promise.resolve(activeIntent) : deps.signal?.aborted ? asked?.then(late => late.ticketId ? null : late, () => null) : undefined;
    if (unused && !lost && (rejected || !maybeWritten)) {
      let late: ReturnType<typeof setTimeout> | undefined;
      const cleanup = unused.then(intent => intent && deps.cancelUploadIntent({ intentId: intent.intentId, secret: intent.secret }));
      try {
        const cancelled = await Promise.race([cleanup, new Promise<null>(resolve => { late = setTimeout(resolve, CANCEL_MS, null); })]);
        if (cancelled?.state === "failed") throw new Error("UPLOAD_CLEANUP_FAILED");
      }
      // After a failed upload the draft already says what to do, and the same lost connection fails this too.
      catch (cleanupError) { if (!failedBeforeCreate) deps.onCleanupError?.(cleanupError); }
      finally { clearTimeout(late); }
    }
    throw failedBeforeCreate ? beforeCreateError(error, code, draft.items) : error;
  }
}

/** Names what did not go. An unknown outcome of the upload is certain for the Ticket: it was not sent. */
function beforeCreateError(error: unknown, code: string | undefined, items: PendingMedia[]) {
  if (code && !/_UNKNOWN$|^UPLOAD_(?:INCOMPLETE|NOT_ALLOWED)$|^VIDEO_INVALID$/.test(code)) return error;
  const name = !items.length ? "CREATE_TICKET_FAILED" : items.some(item => item.isVideo) ? "MEDIA_UPLOAD_FAILED" : "PHOTO_UPLOAD_FAILED";
  return Object.assign(new Error(name), { cause: error });
}
