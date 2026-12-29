import { useMemo } from "react";
import { useMutation, useQuery } from "convex/react";
import type { OptimisticLocalStore } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { FIRST_MESSAGES, MOST_MESSAGES, usePaginatedQuery } from "./early-pages";
import { api } from "@convex/_generated/api";
import type { Id } from "@convex/_generated/dataModel";

export const useSendMessage = () => useMutation(api.conversations.send);

const SENDING = "sending:";
/** A customer's own message that the server has not confirmed yet. */
export const isSending = (message: { _id: string }) => message._id.startsWith(SENDING);
/** The Send it came from. A long text makes several messages. */
export const requestOf = (message: { _id: string }) => message._id.split(":")[1];

export type SendArgs = FunctionArgs<typeof api.conversations.send>;
type ServerMessage = FunctionReturnType<typeof api.conversations.page>["page"][number];
export type MessageQuote = NonNullable<ServerMessage["quote"]>;
export type Quotable = Pick<ServerMessage, "_id" | "role" | "body" | "link" | "media" | "by" | "lineName">;
/** With whose words they are, as the server says it once the message is there. */
export const quoteOf = ({ _id, role, body, link, media, by, lineName }: Quotable): MessageQuote =>
  ({ id: _id, role, body, ...(link ? { link } : {}), ...(media.length ? { hasMedia: true } : {}), ...(by === undefined ? {} : { by }), ...(lineName === undefined ? {} : { lineName }) });

/** The messages one Send makes, oldest first, before the server has them. `media` are its files, which stand with the first one. */
export function messagesOf(sent: SendArgs, at: number, quote?: MessageQuote, media: ServerMessage["media"] = []): ServerMessage[] {
  return [sent.body, ...sent.more ?? []].map((body, index) => ({
    _id: `${SENDING}${sent.requestId}${index ? `:${index + 1}` : ""}` as Id<"ticketMessages">, _creationTime: at, role: "customer", body: body.trim(), media: index ? [] : media,
    ...(!index && quote ? { inReplyTo: quote.id, quote } : {}),
    ...(!index && sent.link?.kind === "external" ? { link: sent.link } : {}),
  }));
}

/**
 * Shows a customer's message in the thread while it is still on its way. Convex
 * swaps it for the saved one in the same moment, and takes it back when sending
 * fails. A message with files stands there already, from the outbox.
 */
export function showSending(store: Pick<OptimisticLocalStore, "getAllQueries" | "setQuery">, sent: SendArgs) {
  if (sent.media?.length) return;
  const pages = store.getAllQueries(api.conversations.page).filter(({ args, value }) => args.id === sent.id && value);
  const quoted = sent.inReplyTo ? pages.flatMap(({ value }) => value!.page).find(message => message._id === sent.inReplyTo) : undefined;
  for (const { args, value } of pages) {
    if (args.paginationOpts.cursor !== null || !value) continue;
    // Newest first, as the server gives them.
    store.setQuery(api.conversations.page, args, { ...value, page: [...messagesOf(sent, Date.now(), quoted && quoteOf(quoted)).reverse(), ...value.page] });
  }
}

/** Sends a customer's words, and shows them meanwhile. */
export function useSendWords() {
  const send = useSendMessage();
  return useMemo(() => send.withOptimisticUpdate(showSending), [send]);
}

export function useConversation(id: Id<"tickets">) {
  const messages = usePaginatedQuery(api.conversations.page, { id }, { initialNumItems: FIRST_MESSAGES, mostItems: MOST_MESSAGES });
  return { messages, send: useSendMessage() };
}

/** Status changes to show between the messages. Asked for together with the first of them. */
export const useTicketProgress = (id: Id<"tickets">) => useQuery(api.conversations.progress, { id });

export function useOpenReplyRequest(id: Id<"tickets">, enabled: boolean) {
  return useQuery(api.conversations.openRequest, enabled ? { id } : "skip");
}

export type TicketMessage = ReturnType<typeof useConversation>["messages"]["results"][number];
