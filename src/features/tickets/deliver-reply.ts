import { keepLocalCopy } from "@/lib/local-copies";
import { errorCode } from "../../../shared/errors";
import type { SendArgs } from "./adapters/conversation";
import type { DisposableTicketDraft } from "./draft";

/** The server says these before it saves anything, also to a second try. So the reply can change and go again. */
export const replyNoReceiptErrors: ReadonlySet<string> = new Set([
  "COMMENT_NOT_FOUND", "INVALID_INPUT", "MEDIA_UNAVAILABLE", "PAGE_UNAVAILABLE", "TICKET_RESOLVED", "VERSION_CONFLICT",
  "MEDIA_LIMIT_EXCEEDED", "COMMENT_TEXT_REQUIRED", "COMMENT_TOO_LONG", "INVALID_MEDIA_INDEX", "INVALID_ANNOTATION_KIND",
  "INVALID_ANNOTATION_POSITION", "INVALID_ANNOTATION_TIME", "ANNOTATION_LIMIT_EXCEEDED",
]);

type Uploads = Pick<Parameters<DisposableTicketDraft["submit"]>[0], "createUploadIntent" | "cancelUploadIntent" | "uploadMedia">;
export type SendWays = Uploads & { send: (args: SendArgs) => Promise<unknown> };

/**
 * Uploads the photos and videos of a customer's message, and then sends it. It needs no form, because the chat may be
 * closed by then. `sent` is what a first try sent: when nobody knows whether that arrived, exactly the same goes again.
 */
export function deliverReply(upload: DisposableTicketDraft, args: SendArgs, sent: SendArgs | undefined, { send, ...uploads }: SendWays, onSaving: (sent: SendArgs) => void) {
  return upload.submit({
    ...uploads, mediaEnabled: true,
    noReceiptErrors: replyNoReceiptErrors,
    createTicket: async ({ requestId, media, annotations, uploadIntentId, uploadIntentSecret }) => {
      const save = async (args: SendArgs) => {
        onSaving(args);
        await send(args);
      };
      // Before the saved message shows, so the chat has the pictures already.
      upload.getSnapshot().items.forEach((item, index) => { if (media[index]) keepLocalCopy(item.previewUrl, media[index].key); });
      const first = sent ?? { ...args, requestId, media, annotations, uploadIntentId, uploadIntentSecret };
      try { await save(first); }
      catch (error) {
        if (!first.answeringRequest || errorCode(error) !== "VERSION_CONFLICT") throw error;
        // Later words were quicker, and they are the answer now. The photos are an ordinary message, without a second upload.
        const { answerRequest: _, expectedVersion: _before, ...rest } = first;
        await save({ ...rest, answeringRequest: false });
      }
    },
    // The server frees what a stopped upload left behind when the permission for it ends.
    onCleanupError: () => {},
  });
}
