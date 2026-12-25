import type { ReactNode } from "react";
import { Dialog } from "@/components/ui/dialog";
import { useI18n } from "@/lib/i18n";
import { areaStatus, shortDate, useShopCopy } from "./shop-copy";
import type { RoomDetail, RoomItem } from "./shop-view";

export type RoomDetailProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: RoomDetail;
  tier: 1 | 2 | 3;
  /** Per-item controls, such as the Out / Put away switch. Names only without it. */
  itemAction?: (row: RoomItem) => ReactNode;
  /** Extra content after the list, such as "Stand here" or "View in store". */
  children?: ReactNode;
  /** Focus on close when the opener has gone, such as the store's Show me. */
  returnFocus?: () => HTMLElement | null;
};

/** A side panel on wide screens and full screen at 390 px. */
export function RoomDetailSheet({ open, onOpenChange, detail, tier, itemAction, children, returnFocus }: RoomDetailProps) {
  const copy = useShopCopy();
  const { language } = useI18n();
  const status = detail.open
    ? detail.opening && copy.openedBy(shortDate(language, detail.opening.at), detail.opening.ticketRef)
    : detail.opensAt <= 1 ? copy.lockedFirst : copy.lockedLevel(detail.opensAt, detail.expToGo, detail.ticketsToGo);
  const note = copy.areaNotes[detail.area];
  // What is already yours comes first; the rest is still in the store.
  const groups = [
    { id: "shop-room-things", title: detail.open ? copy.thingsHere : copy.waiting, items: detail.items.filter(row => row.owned) },
    { id: "shop-room-add", title: copy.canAdd, items: detail.items.filter(row => !row.owned) },
  ].filter(group => group.items.length > 0);
  return <Dialog open={open} onOpenChange={onOpenChange} placement="side" returnFocus={returnFocus} title={copy.areas[detail.area]} description={areaStatus(copy, detail, tier)}>
    <div className="flex flex-col gap-4">
      {(status || note) && <div className="space-y-1">
        {status && <p>{status}</p>}
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </div>}
      {detail.gift && <p className="text-sm">{copy.gift(copy.giftName(detail.gift))}</p>}
      {detail.area !== "street" && groups.length === 0 && <p className="text-sm text-muted-foreground">{copy.nothingYet}</p>}
      {detail.area !== "street" && groups.map(group => <section key={group.id} aria-labelledby={group.id} className="space-y-2">
        <h3 id={group.id} className="text-sm font-semibold">{group.title}</h3>
        <ul className="divide-y divide-border/60 rounded-lg border">
          {group.items.map(row => <li key={row.item.itemId} className="flex min-h-control items-center justify-between gap-3 px-3 py-2">
            <span className="min-w-0">
              <span className="block break-words">{copy.itemName(row.item.itemId)}</span>
              {!row.owned && <span className="block text-xs text-muted-foreground">{copy.areas.street} · {copy.tiers[row.item.tier]}</span>}
            </span>
            {itemAction ? itemAction(row) : row.owned && <span className="shrink-0 text-xs font-medium text-primary">{row.out ? copy.isOut : copy.owned}</span>}
          </li>)}
        </ul>
      </section>)}
      {children}
    </div>
  </Dialog>;
}
