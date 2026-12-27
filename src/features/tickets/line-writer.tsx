import { useState, type MouseEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { focusIsFree } from "@/lib/focus";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import { useSetTeam } from "./adapters/line";
import { UNDO_MS } from "./operation-notices";

/** Who wrote in LINE. A person marked as Team reads as that, also on what they wrote before the mark. */
export const lineAuthor = (team: string, role: string, { lineName, lineTeam }: { lineName: string; lineTeam?: boolean }) =>
  (lineTeam ? ["LINE", lineName, team] : [role, "LINE", lineName]).filter(Boolean).join(" · ");

/** One tap beside a LINE name marks that person as our own team, with Undo. The mark holds in every chat of the bot. */
export function OurTeam({ person, name }: { person: Id<"linePeople">; name: string }) {
  const { t } = useI18n();
  const copy = useCopy(ticketHistoryCopy);
  const setTeam = useSetTeam();
  const [busy, setBusy] = useState(false);
  const failed = (error: unknown) => toast.error(localizeError(error, t));
  function mark({ currentTarget: button }: MouseEvent<HTMLButtonElement>) {
    if (busy) return;
    const entry = button.closest<HTMLElement>("li[tabindex]");
    setBusy(true);
    void setTeam({ personId: person, team: true }).then(changed => {
      toast.success(copy.nowTeam(name || "LINE"), {
        id: `team-${person}`, duration: UNDO_MS,
        // Somebody else marked them a moment before: that is not ours to undo.
        ...(changed ? { action: { label: t("undo"), onClick: () => void setTeam({ personId: person, team: false }).catch(failed) } } : {}),
      });
      // The button is gone now, so the keyboard stays on its entry.
      if (focusIsFree(button)) entry?.focus();
    }, failed).finally(() => setBusy(false));
  }
  return <Button type="button" size="sm" variant="text" busy={busy} aria-label={copy.markTeamNamed(name || "LINE")} onClick={mark}>{copy.markTeam}</Button>;
}

/** The entries that offer the mark: the first of each person in `rows`, so a long thread asks once for each. */
export function firstOfEach(rows: { _id: string; linePerson?: string }[]) {
  const people = new Map<string, string>();
  for (const row of rows) if (row.linePerson && !people.has(row.linePerson)) people.set(row.linePerson, row._id);
  return new Set(people.values());
}
