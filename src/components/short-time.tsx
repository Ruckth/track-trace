import { activityLabel } from "@/lib/activity-time";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** A short time to look at; the full date is its hint and what a screen reader says. */
export function ShortTime({ at, clock = false, className }: {
  at: number;
  /** Keeps the time of day on earlier days too, as in a conversation. */
  clock?: boolean; className?: string;
}) {
  const { t, language, formatDate } = useI18n();
  const full = formatDate(at);
  return <time dateTime={new Date(at).toISOString()} title={full} className={cn("whitespace-nowrap tabular-nums", className)}>
    <span className="sr-only">{full}</span><span aria-hidden>{activityLabel(language, at, t("customerQueueYesterday"), clock)}</span>
  </time>;
}
