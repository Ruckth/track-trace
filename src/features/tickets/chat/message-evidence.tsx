import { Paperclip, PlayCircle } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatClock } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { TicketMessage as Message } from "../adapters/conversation";

export type AvailableMessageEvidence = Extract<NonNullable<Message["evidence"]>, { available: true }>;

/** One quote look for replies, files and notes. */
export const quoteStyle = "block w-full rounded-r-md border-l-2 border-primary/50 px-2 py-1 text-start text-xs text-muted-foreground";
export const quoteButton = "transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring finger:min-h-control";

export function MessageEvidence({ evidence, onOpen }: {
  evidence: NonNullable<Message["evidence"]>;
  onOpen: (evidence: AvailableMessageEvidence) => void;
}) {
  const { t } = useI18n();
  if (!evidence.available) {
    return <p className={quoteStyle}>
      {t(evidence.kind === "annotation" ? "threadQuotedNoteUnavailable" : "threadQuotedFileUnavailable")}
    </p>;
  }
  if (evidence.kind === "media") {
    return <button type="button" onClick={() => onOpen(evidence)}
      className={cn(quoteStyle, quoteButton)}>
      <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        {evidence.mediaType.startsWith("video/")
          ? <PlayCircle className="size-3.5 shrink-0 text-primary" aria-hidden />
          : <Paperclip className="size-3.5 shrink-0 text-primary" aria-hidden />}
        <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{evidence.mediaName}</span>
        <span className="ml-auto shrink-0 font-semibold text-primary">{t("threadShowSource")}<span aria-hidden> →</span></span>
      </span>
    </button>;
  }
  const isMoment = evidence.annotationKind === "time";
  const time = isMoment ? formatClock(evidence.time ?? 0) : "";
  const heading = isMoment
    ? t("threadAboutMoment", { file: evidence.mediaName, time })
    : t("threadAboutNote", { file: evidence.mediaName, label: evidence.label });
  return <button type="button" onClick={() => onOpen(evidence)}
    className={cn(quoteStyle, quoteButton, "space-y-0.5")}>
    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
      {isMoment
        ? <span className="inline-flex shrink-0 items-center rounded bg-primary px-1.5 font-mono font-semibold text-primary-foreground">{time}</span>
        : <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{evidence.label}</span>}
      <span className="min-w-0 [overflow-wrap:anywhere]">{heading}</span>
      <span className="ml-auto shrink-0 font-semibold text-primary">{t("threadShowSource")}<span aria-hidden> →</span></span>
    </span>
    <span className="line-clamp-2 block text-muted-foreground">{evidence.text}</span>
  </button>;
}
