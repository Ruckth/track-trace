import { useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs } from "convex/server";
import { FIRST_MESSAGES, usePaginatedQuery } from "./early-pages";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useSendMessage = () => useMutation(api.conversations.send);

const SENDING = "sending:";
/** A customer's own message that the server has not confirmed yet. */
export const isSending = (message: { _id: string }) => message._id.startsWith(SENDING);

/**
 * Shows a customer's message in the thread while it is still on its way. Convex
 * swaps it for the saved one in the same moment, and takes it back when sending
 * fails: the words are still in the reply box then. Files are uploaded first and
 * have a progress bar of their own.
 */
export function showSending(store: Pick<OptimisticLocalStore, "getAllQueries" | "setQuery">, sent: FunctionArgs<typeof api.conversations.send>) {
  if (sent.media?.length) return;
  const pages = store.getAllQueries(api.conversations.page).filter(({ args, value }) => args.id === sent.id && value);
  const quoted = sent.inReplyTo ? pages.flatMap(({ value }) => value!.page).find(message => message._id === sent.inReplyTo) : undefined;
  for (const { args, value } of pages) {
    if (args.paginationOpts.cursor !== null || !value) continue;
    const at = Date.now();
    // Newest first, as the server gives them.
    const rest = (sent.more ?? []).map((body, index) => ({
      _id: `${SENDING}${sent.requestId}:${index + 2}` as Id<"ticketMessages">, _creationTime: at, role: "customer" as const, body: body.trim(), media: [],
    })).reverse();
    store.setQuery(api.conversations.page, args, { ...value, page: [...rest, {
      _id: (SENDING + sent.requestId) as Id<"ticketMessages">, _creationTime: at, role: "customer", body: sent.body.trim(), media: [],
      ...(quoted ? { inReplyTo: quoted._id, quote: { id: quoted._id, role: quoted.role, body: quoted.body, ...(quoted.link ? { link: quoted.link } : {}), ...(quoted.media.length ? { hasMedia: true } : {}) } } : {}),
      ...(sent.link?.kind === "external" ? { link: sent.link } : {}),
    }, ...value.page] });
  }
}

export function useConversation(id: Id<"tickets">, role: "staff" | "customer") {
  const messages = usePaginatedQuery(api.conversations.page, { id }, { initialNumItems: FIRST_MESSAGES });
  const plain = useSendMessage();
  const send = useMemo(() => role === "customer" ? plain.withOptimisticUpdate(showSending) : plain, [plain, role]);
  return { messages, send };
}

/** Status changes to show between the messages. Asked for together with the first of them. */
export const useTicketProgress = (id: Id<"tickets">) => useQuery(api.conversations.progress, { id });

export function useOpenReplyRequest(id: Id<"tickets">, enabled: boolean) {
  return useQuery(api.conversations.openRequest, enabled ? { id } : "skip");
}

export type TicketMessage = ReturnType<typeof useConversation>["messages"]["results"][number];
