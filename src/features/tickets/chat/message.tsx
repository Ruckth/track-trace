import { Check, Copy, Reply } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { AskMessage } from "@/features/questions/ask-message";
import { clockLabel } from "@/lib/activity-time";
import { useI18n } from "@/lib/i18n";
import type { MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { pageName } from "../../../../shared/ticket-pages";
import type { TicketMessage } from "../adapters/conversation";
import { useChatCopy } from "./chat-copy";
import type { ChatItem, Side } from "./items";
import { MessageEvidence, quoteButton, quoteStyle, type AvailableMessageEvidence } from "./message-evidence";
import { MessageLink, SharedPageLink } from "./message-link";
import { MessageText } from "./message-text";
import { MessageWay } from "./message-way";
import { OutgoingReply } from "./outgoing-reply";
import { PictureBlock } from "./picture-block";
import { useSlide } from "./use-slide";

export type MessageActions = {
  onReply?: (message: TicketMessage) => void;
  /** Goes to the message that was answered. */
  onJump?: (messageId: Id<"ticketMessages">) => void;
  canJump?: (messageId: Id<"ticketMessages">) => boolean;
  onOpenAsk?: (askId: string) => void;
  onOpenMedia: (key: string) => void;
  /** How many notes are on a file. */
  notesOn?: (key: string) => number;
  /** Opens a template page over the Ticket. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  /** The address of a file of this Ticket. */
  urlOf: (key: string) => string | undefined;
  /** For what did not go: sends it again, or takes it away. */
  onRetry?: (requestId: string) => void; onDiscard?: (requestId: string) => void;
  /** For photos on their way: back into the box. */
  onCancel?: (requestId: string) => void;
  /** What staff can do with a name, beside it. */
  besideName?: (message: TicketMessage) => ReactNode;
};

/** One bubble with who, when and what can be done with it. Customers and staff use the same one. */
export function Message({ item, mine, actions, chosen, onChoose, justSent, found, opening, openingFiles }: {
  item: Extract<ChatItem, { kind: "message" }>; mine: Side; actions: MessageActions;
  /** On a phone a tap shows the actions. */
  chosen: boolean; onChoose: () => void;
  /** The reader's newest message, sent while this page was open. */
  justSent: boolean;
  /** Where the word stands that somebody looks for. */
  found: boolean;
  /** What stands in the first bubble, instead of a message. */
  opening?: ReactNode;
  openingFiles?: MediaItem[];
}) {
  const { t, formatDate, language } = useI18n();
  const copy = useChatCopy();
  const [copied, setCopied] = useState(false);
  const { entry, first, last } = item;
  const { message } = entry;
  const own = entry.role === mine;
  // On the customer's side only what somebody else of theirs wrote has a name.
  const colleague = own && mine === "customer" && entry.name;
  const author = colleague || [!message?.lineTeam && t(own && mine === "customer" ? "threadYou" : entry.role === "staff" ? "threadTeam" : "threadCustomer"), entry.name].filter(Boolean).join(" · ");
  const reply = message && !entry.open && actions.onReply ? () => actions.onReply!(message) : undefined;
  const slide = useSlide(reply);
  const text = message && !message.ask ? message.body : "";
  const files = message ? message.media : openingFiles ?? [];
  // Photos alone need no bubble around nothing.
  const said = message ? Boolean(message.body || message.quote || message.evidence || message.ask || message.link) : Boolean(opening);
  const shape = "min-w-0 max-w-[min(100%_-_5.5rem,28.75rem)] touch-pan-y touch-pinch-zoom computer:max-w-[min(100%_-_16rem,28.75rem)]";
  // A tap is a shortcut to buttons that keyboards and screen readers reach by themselves.
  const bubble = said && <div data-slot="bubble" {...slide} onClick={event => {
    if (!(event.target as Element).closest("a, button") && window.getSelection()?.isCollapsed !== false) onChoose();
  }} className={cn(shape, "space-y-1.5 rounded-2xl border px-3 py-1.5 text-sm leading-relaxed", own ? "rounded-ee-md border-primary/60" : "rounded-ss-md", found && "outline outline-2 outline-primary")}>
    {message ? <Content message={message} mine={mine} actions={actions} onReply={reply} /> : opening}
  </div>;
  const pictures = files.length > 0 && <div {...slide} className={shape}><PictureBlock files={files} notesOn={actions.notesOn} onOpen={entry.open ? undefined : actions.onOpenMedia} /></div>;

  return <li {...(message ? { "data-message-id": entry.id } : { "data-opening": "" })} data-place={entry.id} tabIndex={-1} data-side={own ? "own" : "other"}
    className={cn("group/message flex min-w-0 flex-col rounded-md outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring", first ? "pt-2.5" : "pt-1", own ? "items-end" : "items-start")}>
    {/* Their own side needs no name, unless a key or somebody in LINE wrote for the team, or a colleague of the customer did. */}
    {first && (!own || entry.name) ? <div className="flex max-w-full flex-wrap items-center gap-x-1.5 px-0.5 text-xs leading-5">
      <span className="font-semibold [overflow-wrap:anywhere]">{author}</span>{message && actions.besideName?.(message)}
    </div> : <span className="sr-only">{author}</span>}
    {bubble && pictures && <div className={cn("flex w-full pb-1", own && "flex-row-reverse")}>{bubble}</div>}
    <div className={cn("flex w-full flex-wrap items-end gap-x-1.5 computer:flex-nowrap", own && "flex-row-reverse")}>
      {pictures || bubble}
      {/* Beside a photo without words it is the place to tap for the actions. */}
      {last && !entry.open && <span onClick={said ? undefined : onChoose} className="flex h-5 shrink-0 items-center gap-0.5 text-xs text-muted-foreground">
        {justSent && <Check role="img" aria-label={copy.sent} className="size-3.5" />}
        <time dateTime={new Date(entry.at).toISOString()} title={formatDate(entry.at)} className="tabular-nums">
          <span className="sr-only">{formatDate(entry.at)}</span><span aria-hidden>{clockLabel(language, entry.at)}</span>
        </time>
      </span>}
      {(reply || text) && <div data-slot="message-actions" className={cn("flex shrink-0 gap-0.5",
        // A phone keeps them out of sight until a tap, a mouse until it is over the message.
        "computer:opacity-0 computer:group-focus-within/message:opacity-100 computer:group-hover/message:opacity-100",
        chosen ? "finger:basis-full" : "finger:sr-only finger:focus-within:not-sr-only finger:focus-within:basis-full", own && "justify-end")}>
        {reply && <Button type="button" size="sm" variant="ghost" className="px-2 text-muted-foreground" onClick={reply}
          aria-label={t("threadReplyTo", { name: author, date: formatDate(entry.at) })}><Reply aria-hidden />{t("threadReply")}</Button>}
        {text && <Button type="button" size="sm" variant="ghost" className="px-2 text-muted-foreground" onClick={() => {
          void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }, () => undefined);
        }}>{copied ? <Check aria-hidden /> : <Copy aria-hidden />}{copied ? copy.copied : copy.copy}</Button>}
        {text && <span role="status" className="sr-only">{copied && copy.copied}</span>}
      </div>}
    </div>
    {last && entry.open && (entry.upload ? <OutgoingReply upload={entry.upload} onCancel={entry.again ? undefined : actions.onCancel && (() => actions.onCancel!(entry.request!))} />
      : <MessageWay failed={entry.failed} onRetry={actions.onRetry} onDiscard={actions.onDiscard} />)}
  </li>;
}

/** The words of a message that can be found and copied. */
export const wordsOf = ({ ask, link, body }: TicketMessage) => !ask ? body
  // A plan and its questions are one thing in one message.
  : link?.kind === "page" && link.template !== undefined && ask.state !== "withdrawn" && body !== ask.title ? body : "";

function Content({ message, mine, actions, onReply }: { message: TicketMessage; mine: Side; actions: MessageActions; onReply?: () => void }) {
  const { t, language } = useI18n();
  const { quote, evidence, ask, link, inReplyTo } = message;
  const quoteText = quote && [
    // Words from the LINE group have no name for the customer's people, and are not their own either.
    quote.by || t(quote.by === "" || quote.lineName === "" ? "threadOther" : quote.role === mine && mine === "customer" ? "threadYou" : quote.role === "staff" ? "threadTeam" : "threadCustomer"),
    quote.link?.kind === "page" ? pageName(quote.link.title, language) : quote.body || quote.link?.url || (quote.hasMedia && t("feedAttachmentReply")),
  ].filter(Boolean).join(" · ");
  const planShown = ask !== undefined && link?.kind === "page" && link.template !== undefined;
  const words = wordsOf(message);
  return <>
    {quoteText && (actions.onJump && inReplyTo && actions.canJump?.(inReplyTo) !== false
      ? <button type="button" onClick={() => actions.onJump!(inReplyTo)} className={cn(quoteStyle, quoteButton)}><span className="line-clamp-2">{quoteText}</span></button>
      : <p className={quoteStyle}><span className="line-clamp-2">{quoteText}</span></p>)}
    {evidence && <MessageEvidence evidence={evidence} url={evidence.available ? actions.urlOf(evidence.mediaKey) : undefined} onOpen={actions.onOpenEvidence} />}
    {ask && !planShown && <AskMessage ask={ask} onOpen={actions.onOpenAsk} />}
    {words && <MessageText text={words} />}
    {link?.kind === "page" && link.template ? <SharedPageLink link={link} ask={ask} onOpen={actions.onOpenPage} onAnswer={actions.onOpenAsk} />
      : link && ask?.state !== "withdrawn" && <MessageLink link={link} onQuote={onReply} />}
  </>;
}
