import { CalendarDays } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { useMinute } from "@/lib/use-minute";
import { bangkokDay, dayName } from "../../../shared/planned-day";

/** The day the customer can expect, under the title of their issue. */
export function TicketPlanned({ ticket }: { ticket: Ticket }) {
  const { t, language } = useI18n();
  const today = bangkokDay(useMinute());
  const day = ticket.plannedFor;
  if (day === undefined || ticket.status === "done" || ticket.lifecycle !== "active") return null;
  return <p className="flex items-center gap-1.5 text-sm font-medium">
    <CalendarDays aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    {t(day < today ? "wasPlannedFor" : "plannedFor", { day: dayName(day, language) })}
  </p>;
}
