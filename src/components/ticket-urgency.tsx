import { Flag } from "lucide-react";
import { Chip, type Tone } from "@/components/ui/chip";
import { useExplorerCopy } from "@/lib/explorer-copy";
import { useI18n } from "@/lib/i18n";
import { urgencyBand } from "@/lib/urgency-score";

const bandTone: Record<ReturnType<typeof urgencyBand>, Tone> = {
  unscored: "neutral", low: "emerald", medium: "amber", high: "orange", critical: "red",
};

/** The urgency band and score. Color repeats what the text already says. `labelled` is for places whose label or column already says "Urgency". */
export function TicketUrgency({ score, labelled }: { score?: number; labelled?: boolean }) {
  const { t } = useI18n();
  const copy = useExplorerCopy();
  if (score === undefined) return <span className="text-xs text-muted-foreground">{labelled ? copy.bands.unscored : t("urgencyUnscoredShort")}</span>;
  const band = urgencyBand(score);
  return <Chip tone={bandTone[band]} icon={Flag} className="shrink-0 whitespace-nowrap tabular-nums">
    <span className="sr-only">{copy.urgency} · </span>{copy.bands[band]} · {score}
  </Chip>;
}
