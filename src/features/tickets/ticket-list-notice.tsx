import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Says that the open Ticket left the list beside it, for example because its status changed. */
export function TicketListNotice({ inResults, archived, className }: { inResults?: boolean; archived: boolean; className?: string }) {
  const { t } = useI18n();
  const [wasListed, setWasListed] = useState(inResults === true);
  useEffect(() => { if (inResults) setWasListed(true); }, [inResults]);
  const leftResults = wasListed && inResults === false;
  // An archived Ticket shows its date and Restore, so there the news is for screen readers only.
  return <p role="status" aria-live="polite" className={leftResults && !archived ? cn("text-xs text-muted-foreground", className) : "sr-only"}>
    {leftResults && t(archived ? "detailArchivedOutsideResults" : "detailLeftResults")}
  </p>;
}
