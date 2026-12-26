import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { localizeError, useI18n } from "@/lib/i18n";
import { useDraftAdapter } from "../adapter";
import { isSending, requestOf, useSendWords, type TicketMessage } from "../adapters/conversation";
import type { SendWays } from "../deliver-reply";
import { ReplyDrafts, type Replies } from "../reply-drafts";
import { useChatCopy } from "./chat-copy";
import { Outbox, type Outgoing } from "./outbox";

function outboxOf(replies: Replies, ways: SendWays) {
  return replies.outbox ??= new Outbox(replies.person, ways);
}

/** The messages of the signed-in customer on their way, for all issues. */
export function useOutbox() {
  const replies = useContext(ReplyDrafts);
  if (!replies) throw new Error("TicketReplyDraftProvider is required");
  const send = useSendWords();
  const { createUploadIntent, cancelUploadIntent } = useDraftAdapter();
  const [outbox] = useState(() => outboxOf(replies, { send, createUploadIntent, cancelUploadIntent }));
  return outbox;
}

/** Those of one issue, while its chat is on the screen. */
export function useOutgoing(outbox: Outbox, ticketId: string) {
  const all = useSyncExternalStore(outbox.subscribe, outbox.getSnapshot);
  useEffect(() => outbox.watch(ticketId), [outbox, ticketId]);
  return all.filter(entry => entry.args.id === ticketId);
}

/** Tells the outbox which ones the chat has among its messages. */
export function useTaken(outbox: Outbox, messages: TicketMessage[]) {
  useEffect(() => { for (const message of messages) if (isSending(message)) outbox.taken(requestOf(message)); }, [outbox, messages]);
}

/** Why a message did not go. */
export function useFailure() {
  const { t } = useI18n();
  const copy = useChatCopy();
  return (code: string | undefined) => code === "VERSION_CONFLICT" ? copy.somethingNew : code === "UPLOAD_WRITE_UNKNOWN" ? copy.notSure : localizeError(new Error(code), t);
}

/** Says so while another issue, or none, is open. In its own chat the message says it. */
export function useMissedFailure(outbox: Outbox) {
  const copy = useChatCopy(), failure = useFailure();
  return ({ args, number }: Pick<Outgoing, "args" | "number">) => {
    if (outbox.isWatched(args.id)) return;
    const code = outbox.getSnapshot().find(entry => entry.args.requestId === args.requestId)?.error;
    toast.error(`${number} \u00b7 ${copy.notSent}. ${failure(code)}`);
  };
}
