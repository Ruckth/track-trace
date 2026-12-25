import { useState } from "react";
import { toast } from "sonner";
import type { ShopProgress } from "../../../shared/shop-contracts";
import { CATALOGUE_VERSION, type CatalogueItem } from "../../../shared/shop-rules";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { ItemCard } from "./item-card";
import { useShopCopy, type ShopCopy } from "./shop-copy";
import { storeTier } from "./shop-view";
import { FailureNote, useConfirmRequest } from "./store-request";
import { itemHome, storeSections, tokenCards, type StaleCode, type StoreActions, type StoreFailure, type StoreTab } from "./store-view";
import { TokenTab } from "./token-tab";

const TABS = ["sale", "tokens"] as const satisfies readonly StoreTab[];

/** Where the thing goes, before buying. */
function placement(copy: ShopCopy, item: CatalogueItem, progress: ShopProgress) {
  const home = itemHome(item, progress);
  return home.kind === "area" && !home.open ? copy.waitsIn(copy.areas[home.area], home.opensAt) : copy.goesOn(copy.spots[item.spot] ?? item.spot);
}

/** Where the thing went, after buying. */
function bought(copy: ShopCopy, item: CatalogueItem, progress: ShopProgress) {
  const name = copy.itemName(item.itemId);
  const home = itemHome(item, progress);
  if (home.kind === "character") return copy.boughtWorn(name);
  return home.open ? copy.boughtOut(name, home.area) : copy.boughtWaits(name, copy.areas[home.area], home.opensAt);
}

/** Lamp Post Supply: For sale and Arcade tokens. A side panel on wide screens, full screen at 390 px. */
export function StoreDialog({ staffId, tab, onTabChange, onClose, progress, actions, stale, onFailure, onShow, returnFocus }: {
  staffId: string;
  tab: StoreTab | null;
  onTabChange: (tab: StoreTab) => void;
  onClose: () => void;
  progress: ShopProgress;
  actions: StoreActions;
  stale: StaleCode | null;
  onFailure: (failure: StoreFailure) => void;
  /** Closes the store and opens the room, or the character, where the thing lives. */
  onShow: (item: CatalogueItem) => void;
  /** Focus on close when the opener has gone, such as a room's View in store. */
  returnFocus?: () => HTMLElement | null;
}) {
  const copy = useShopCopy();
  const [confirm, setConfirm] = useState<{ item: CatalogueItem; open: boolean } | null>(null);
  const request = useConfirmRequest(staffId, onFailure);
  const startBuy = (item: CatalogueItem) => { request.clear(); setConfirm({ item, open: true }); };
  const buy = async () => {
    if (!confirm) return;
    const { item } = confirm;
    const done = bought(copy, item, progress);
    const receipt = await request.run(`item:${item.itemId}`, CATALOGUE_VERSION, ({ requestId, version }) =>
      actions.purchase({ itemId: item.itemId, requestId, expectedCatalogueVersion: version }));
    if (!receipt) return;
    setConfirm({ item, open: false });
    toast.success(done, { action: { label: copy.showMe, onClick: () => onShow(item) } });
  };
  const tabNames: Record<StoreTab, string> = { sale: copy.forSale, tokens: copy.arcadeTokens };
  const price = confirm && copy.price(confirm.item.price.currency, confirm.item.price.amount);

  return <>
    <Dialog open={tab !== null} onOpenChange={open => { if (!open) onClose(); }} placement="side" mobileFullScreen clearHeader returnFocus={returnFocus}
      title={copy.storeTitle} description={copy.tiers[storeTier(progress.level)]}>
      <div className="flex flex-col gap-4">
        <div className="space-y-1">
          {progress.bolts < 0 && <p className="font-medium text-destructive">{copy.owed(-progress.bolts)}</p>}
          <p className="font-mono text-sm tabular-nums">{copy.balance(progress.bolts, progress.tokens)}</p>
        </div>
        {/* WAI-ARIA tabs: one Tab stop; the arrow keys, Home and End choose a section. */}
        <div role="tablist" aria-label={copy.storeSections} className="aurora-control inline-flex max-w-full self-start rounded-lg p-0.5" onKeyDown={event => {
          const index = tab === null ? 0 : TABS.indexOf(tab);
          const next = event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1
            : event.key === "ArrowRight" ? (index + 1) % TABS.length : event.key === "ArrowLeft" ? (index - 1 + TABS.length) % TABS.length : -1;
          if (next < 0) return;
          event.preventDefault();
          onTabChange(TABS[next]);
          event.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
        }}>
          {TABS.map(value => <Button key={value} id={`shop-store-tab-${value}`} type="button" role="tab" size="sm" variant="ghost" aria-selected={value === tab}
            aria-controls="shop-store-panel" tabIndex={value === tab ? 0 : -1} data-state={value === tab ? "on" : "off"}
            onClick={() => onTabChange(value)}
            className={cn("px-3 text-muted-foreground", value === tab && "chosen-line font-semibold text-primary")}>
            <span data-label={tabNames[value]} className="steady-label">{tabNames[value]}</span>
          </Button>)}
        </div>
        {/* A newer catalogue or rate locks buying and swapping on both tabs until a reload. */}
        {stale && <FailureNote failure={{ code: stale, reload: true, keepRequest: false }} />}
        {/* A Tab stop of its own, so Tab reaches the panel even when every offer in it is disabled. */}
        <div id="shop-store-panel" role="tabpanel" tabIndex={0} aria-labelledby={`shop-store-tab-${tab ?? "sale"}`}
          className="flex flex-col gap-4 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {tab === "tokens"
            ? <TokenTab staffId={staffId} bolts={progress.bolts} cards={tokenCards(progress)} locked={stale !== null} exchange={actions.exchangeTokens} onBuy={startBuy} onShow={onShow} onFailure={onFailure} />
            : storeSections(progress).map(section => <section key={section.tier} aria-labelledby={`shop-tier-${section.tier}`} className="flex flex-col gap-2">
              <h3 id={`shop-tier-${section.tier}`} className="text-sm font-semibold">{copy.tierSection(section.tier, section.level)}</h3>
              <ul className="grid gap-3 sm:grid-cols-2">
                {section.cards.map(card => <ItemCard key={card.item.itemId} card={card} locked={stale !== null} onBuy={startBuy} onShow={onShow} />)}
              </ul>
            </section>)}
        </div>
      </div>
    </Dialog>
    <AlertDialog open={confirm?.open ?? false} onOpenChange={open => { if (!open && confirm) setConfirm({ ...confirm, open: false }); }}
      title={confirm && price ? copy.confirmBuy(copy.itemName(confirm.item.itemId), price) : ""}
      description={confirm ? placement(copy, confirm.item, progress) : ""}
      confirmLabel={request.failure ? copy.tryAgain : copy.buy} onConfirm={() => void buy()} keepOpen busy={request.busy} confirmDisabled={stale !== null} confirmVariant="default"
      // After a purchase the Buy button is gone, so focus the card's own button (Show me, or Buy after Cancel).
      finalFocus={() => confirm && document.querySelector<HTMLElement>(`[data-shop-item="${confirm.item.itemId}"] button:not(:disabled)`)}>
      {confirm?.item.kind === "helper" && <p className="mt-2 text-sm">{copy.helperNote}</p>}
      <FailureNote failure={request.failure} />
    </AlertDialog>
  </>;
}
