import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TicketMessage as Message } from "../adapters/conversation";
import { QuotedFile } from "./quoted-file";

export type AvailableMessageEvidence = Extract<NonNullable<Message["evidence"]>, { available: true }>;

/** One quote look for replies, files and notes. */
export const quoteStyle = "block w-full rounded-r-md border-l-2 border-primary/50 px-2 py-1 text-start text-xs text-muted-foreground";
export const quoteButton = "transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring finger:min-h-control";

export function MessageEvidence({ evidence, url, onOpen }: {
  evidence: NonNullable<Message["evidence"]>;
  /** Of the file it is about. */
  url?: string;
  onOpen: (evidence: AvailableMessageEvidence) => void;
}) {
  const { t } = useI18n();
  if (!evidence.available) {
    return <p className={quoteStyle}>
      {t(evidence.kind === "annotation" ? "threadQuotedNoteUnavailable" : "threadQuotedFileUnavailable")}
    </p>;
  }
  return <button type="button" onClick={() => onOpen(evidence)} className={cn(quoteStyle, quoteButton)}>
    <QuotedFile file={{ key: evidence.mediaKey, name: evidence.mediaName, type: evidence.mediaType, url }}
      note={evidence.kind === "annotation" ? { label: evidence.label, text: evidence.text, time: evidence.annotationKind === "time" ? evidence.time ?? 0 : undefined } : undefined} />
  </button>;
}
