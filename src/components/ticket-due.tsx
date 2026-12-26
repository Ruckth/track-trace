import { CalendarClock } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";
import { useStaffCopy } from "@/lib/staff-copy";
import { useMinute } from "@/lib/use-minute";
import { addDays, bangkokDay, shortDay } from "../../shared/planned-day";
import type { TicketSummary } from "../../shared/ticket-contracts";

/** The ready day, in a list only once it needs a look: within two days, or past. */
export function useTicketDue(item: Pick<TicketSummary, "plannedFor" | "status" | "lifecycle">) {
  const { language } = useI18n();
  const copy = useStaffCopy();
  const today = bangkokDay(useMinute());
  const day = item.plannedFor;
  if (day === undefined || item.status === "done" || item.lifecycle !== "active" || day > addDays(today, 2)) return null;
  return <Chip tone={day < today ? "red" : day === today ? "amber" : "neutral"} icon={CalendarClock}>
    {(day < today ? copy.wasDue : copy.readyOn)(shortDay(day, language))}
  </Chip>;
}
