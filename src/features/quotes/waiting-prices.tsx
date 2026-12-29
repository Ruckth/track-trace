import { useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Rows } from "@/components/ui/section";
import { useCopy } from "@/lib/i18n";
import { baht } from "../../../shared/page-templates/client/sums";
import { useWaitingPrices } from "./adapters/quotes";
import { quoteStaffCopy } from "./staff-copy";

/** For an Owner: the Requests whose price waits for an OK, the longest first. Nothing shows when none waits. */
export function WaitingPrices({ onOpen }: { onOpen: (id: Id<"tickets">, projectKey: string) => void }) {
  const copy = useCopy(quoteStaffCopy);
  const rows = useWaitingPrices(true);
  const [open, setOpen] = useState(false);
  if (!open && !rows?.length) return null;
  return <>
    <Button type="button" variant="outline" className="px-2.5" aria-haspopup="dialog" onClick={() => setOpen(true)}>{copy.waitingList(rows?.length ?? 0)}</Button>
    <Dialog open={open} onOpenChange={setOpen} title={copy.waitingTitle} size="sm">
      {rows?.length ? <Rows>
        {rows.map(row => <li key={row.id}>
          <button type="button" className="w-full rounded-md py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => { setOpen(false); onOpen(row.id, row.projectKey); }}>
            <span className="block font-medium [overflow-wrap:anywhere]">{row.title}</span>
            <span className="block text-muted-foreground [overflow-wrap:anywhere]">{row.ref} · {copy.priceLine(row.baht ? baht(row.baht * 100) : copy.free, row.days)}{row.writer && ` · ${copy.by(row.writer)}`}</span>
          </button>
        </li>)}
      </Rows> : <p className="text-sm text-muted-foreground">{copy.waitingNone}</p>}
    </Dialog>
  </>;
}
