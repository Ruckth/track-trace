import { useEffect, useId, useRef, type ReactNode } from "react";
import { Check } from "lucide-react";
import { SmallPicture, VideoStill } from "@/components/small-picture";
import { stretchedTarget } from "@/components/ticket-row";
import { TicketStatusMark } from "@/components/ticket-status-mark";
import { NeededBy } from "@/features/questions/needed-by-chip";
import { answerWords, fill, useQuestionCopy } from "@/features/questions/question-copy";
import { activityLabel } from "@/lib/activity-time";
import { addPlace, type DroppedFiles } from "@/lib/file-drop";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { MEDIA_POLICY, type TicketSummary } from "../../../shared/ticket-contracts";
import { localizeAnswerSummary } from "../../../shared/customer-asks";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { inOneLanguage } from "../../../shared/price-ask";
import { customerTicketState, expectsPlainAnswer, isMine } from "../../../shared/ticket-state";
import { firstLine, secondLine, type Turn, type UnreadReason } from "./customer-queue";
import type { Unsent } from "./saved-replies";

/** A Request closed after the customer's no was not fixed. */
export const customerStateKey = (state: ReturnType<typeof customerTicketState>, declined?: boolean) =>
  state === "fixed" && declined ? "customerStateNotGoing" as const : customerStateKeys[state];

/** The mark that goes with each state in words, so colour and text never disagree. */
export function customerStateMark(state: ReturnType<typeof customerTicketState>, status: TicketSummary["status"]) {
  return state === "your_turn" ? "waiting" as const : state === "fixed" ? "done" as const
    : state === "sent" || status === "new" ? "new" as const : status === "acknowledged" ? "acknowledged" as const : "in_progress" as const;
}
export const customerStateKeys = {
  sent: "customerStateSent", working: "customerStateWorking", your_turn: "customerStateYourTurn", fixed: "customerStateFixed",
} as const;

const pictureEdge = "rounded-[.625rem] border";

/**
 * One issue in the customer's list: its topic and who spoke last, or what the
 * team asked and what that is about. Two buttons answer without opening it.
 */
export function CustomerTicketRow({ item, turn, found = false, unread, unsent, note, buttons, answered = false, selected = false, onOpen, onFiles }: {
  item: TicketSummary;
  /** What it asks of the customer. */
  turn?: Turn;
  /** One of the search results, which come from every section: number and state are written. */
  found?: boolean;
  unread?: UnreadReason;
  /** Words or photos that have not gone yet. */
  unsent?: Unsent;
  /** Under the second line. */
  note?: ReactNode;
  buttons?: ReactNode;
  /** Its question has an answer, so the row only opens the issue. */
  answered?: boolean;
  selected?: boolean;
  onOpen: () => void;
  /** Files dropped on it. A finished issue takes none. */
  onFiles?: (dropped: DroppedFiles) => void;
}) {
  const { t, language, formatDate } = useI18n();
  const copy = useQuestionCopy();
  const id = useId();
  const photos = (count: number) => count === 1 ? t("onePhoto") : t("manyPhotos", { count });
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  const state = customerTicketState(item), status = t(customerStateKey(state, item.declined));
  const { ask, others = 0, kind } = turn ?? {};
  const first = firstLine(item, turn), asked = first !== item.title, title = inOneLanguage(first, language);
  // Only somebody else of the same customer can answer what is open.
  const waitsFor = turn ? undefined : item.openAsks?.find(open => !isMine(open))?.theirs;
  const line = secondLine(item, turn);
  // Somebody else wrote it. Without a name when it is none of their customer now, or it was in LINE.
  const colleague = item.latestReply ? item.latestReply.by : item.sentBy;
  const said = line?.kind === "said" ? t("feedLatestReply", {
    name: line.by === "team" ? t("threadTeam") : colleague === undefined ? t("threadYou") : colleague || t("threadOther"),
    reply: (line.fromAnswers ? localizeAnswerSummary(line.text, answerWords(copy)) : line.text) || (line.photos ? photos(line.photos) : t(line.hasLink ? "feedLinkReply" : "feedAttachmentReply")),
  }) : undefined;
  const reply = item.latestReply;
  const updatedAt = Math.max(item.updatedAt, reply?.at ?? 0);
  // The customer's own last message already starts with "You".
  const youReplied = !turn && item.status === "waiting" && !expectsPlainAnswer(item) && !item.openAsks?.length && reply?.role !== "customer" && reply?.answeredCustomerRequest;
  const covered = item.photoCount || item.mediaCount;
  const example = ask?.example?.kind === "code" ? ask.example.text : undefined;
  const row = useRef<HTMLDivElement>(null);
  const closed = state === "fixed", takesFiles = Boolean(onFiles) && item.status !== "done";
  const drop = useRef({ onFiles, photos: 0, videos: 0 });
  useEffect(() => { drop.current = { onFiles, photos: item.photoCount ?? 0, videos: item.mediaCount - (item.photoCount ?? 0) }; });
  useEffect(() => {
    if (takesFiles) return addPlace(row.current!, { look: "row", label: "", take: dropped => drop.current.onFiles?.(dropped),
      room: () => ({ photos: MEDIA_POLICY.image.maxCount - drop.current.photos, videos: MEDIA_POLICY.video.maxCount - drop.current.videos }) });
  }, [takesFiles]);
  return <div ref={row} data-ticket-row={item._id} data-turn-row={turn && ""} data-closed={closed || undefined}
    className={cn("relative flex min-w-0 items-start gap-3 px-1 py-2.5 transition-colors [overflow-wrap:anywhere] hover:bg-muted lg:pe-1.5 lg:ps-3",
      !takesFiles && "[[data-files-over]_&]:opacity-45",
      selected && "shadow-[inset_3px_0_0_hsl(var(--primary))] forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]")}>
    <div className="min-w-0 flex-1">
      <button type="button" data-ticket-id={item._id} aria-current={selected ? "true" : undefined} aria-describedby={`${id}-line ${id}-facts`}
        aria-label={asked && !answered ? [fill(copy.answerNamed, { x: title }), ...ask ? [] : [reference]].join(", ") : [t("viewTicket", { ticket: reference }), item.title, status].join(", ")}
        className={cn("-my-0.5 block min-h-6 w-full", stretchedTarget)} onClick={onOpen}>
        <span className="line-clamp-2 text-sm font-semibold leading-5">{title}</span>
      </button>
      {(unsent || line) && <p id={`${id}-line`} data-ticket-excerpt className="line-clamp-1 text-control leading-5 text-muted-foreground">
        {unsent ? <><b className="font-semibold text-tone-amber">{t("notSentYet")}</b> {unsent.text || photos(unsent.photos)}</>
          : line?.kind === "fixed" ? <b className="font-semibold text-tone-emerald">{copy.isItFixed}</b>
          : line?.kind === "update" ? <b className="font-semibold text-primary">{copy.sendUpdate}</b>
          // Yes and No say what to do themselves.
          : said ?? <>{kind !== "yesno" && <b className="font-semibold text-primary">{copy.open} </b>}{item.title}</>}
      </p>}
      {note}
      <p id={`${id}-facts`} className="flex min-w-0 flex-wrap items-center gap-x-2.5 text-xs leading-5 text-muted-foreground">
        <time data-ticket-activity className="whitespace-nowrap tabular-nums" dateTime={new Date(updatedAt).toISOString()}>
          <span className="sr-only">{t("updatedOn", { date: formatDate(updatedAt) })}</span>
          <span aria-hidden>{activityLabel(language, updatedAt, t("customerQueueYesterday"))}</span>
        </time>
        {found && <><span className="font-mono">{reference}</span><TicketStatusMark className="text-xs" status={customerStateMark(state, item.status)} label={status} /></>}
        {unread && <span data-unread className="inline-flex items-center gap-1 font-semibold text-primary">
          <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
          {/* In Your turn the lines above say it already, unless a question stands in front of the reply. */}
          <span className={cn(turn && !(ask && unread === "newReply") && "sr-only")}>{copy[unread]}</span>
        </span>}
        {youReplied && <span className="inline-flex items-center gap-1 font-semibold text-tone-emerald"><Check aria-hidden className="size-3.5" />{t("customerQueueYouReplied")}</span>}
        {waitsFor !== undefined && <span className="font-semibold text-foreground">{waitsFor ? fill(copy.waitsFor, { n: waitsFor }) : copy.waiting}</span>}
        {kind === "questions" && ask?.questionCount !== undefined && <span className="font-semibold text-foreground">{ask.questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: ask.questionCount })}</span>}
        {ask?.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
        {others > 0 && <span className="font-semibold">{fill(copy.more, { n: others })}</span>}
        {ask?.remindedAt !== undefined && unread !== "reminder" && <span className="font-semibold text-primary">{copy.reminder}</span>}
        {covered > 0 && <span className="sr-only">{item.photoCount ? photos(item.photoCount) : t("detailMedia", { count: item.mediaCount })}</span>}
      </p>
      {buttons && <div role="group" aria-label={kind === "fixed" ? `${title}, ${copy.isItFixed}` : title} className="relative z-[1] mt-1.5 flex w-fit max-w-full flex-wrap items-center gap-2">{buttons}</div>}
    </div>
    {item.cover ? <span aria-hidden data-slot="cover" className="relative size-14 shrink-0">
      {item.cover.type.startsWith("video/") ? <VideoStill url={item.cover.url} className="size-full rounded-[.625rem]" />
        : <SmallPicture url={item.cover.url} loading="lazy" className={cn("size-full bg-muted object-cover", pictureEdge)} />}
      {covered > 1 && <span className="absolute bottom-[3px] end-[3px] inline-flex min-h-5 items-center rounded-full bg-background px-1.5 text-xs font-semibold tabular-nums text-foreground">{covered}</span>}
    </span> : example !== undefined && <span aria-hidden data-slot="example" className={cn("block size-14 shrink-0 overflow-hidden whitespace-pre p-1 font-mono text-xs leading-4", pictureEdge)}>{example}</span>}
  </div>;
}
