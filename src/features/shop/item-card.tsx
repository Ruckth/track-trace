import { Armchair, Gamepad2, Shirt, Sparkles, UserRound, type LucideIcon } from "lucide-react";
import type { CatalogueItem, ItemKind } from "../../../shared/shop-rules";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useShopCopy } from "./shop-copy";
import type { StoreCard } from "./store-view";

// Placeholder until item sprites ship (SPRITES["item:<itemId>"]).
const KIND_ICON: Record<ItemKind, LucideIcon> = { furniture: Armchair, decoration: Sparkles, outfit: Shirt, helper: UserRound, arcade: Gamepad2 };

/** One thing at Lamp Post Supply. Later tiers show as dark silhouettes with their name and price. */
export function ItemCard({ card: { item, state }, locked = false, onBuy, onShow }: {
  card: StoreCard;
  /** The store needs a reload, so Buy stays disabled. */
  locked?: boolean;
  onBuy: (item: CatalogueItem) => void;
  onShow: (item: CatalogueItem) => void;
}) {
  const { copy } = useShopCopy();
  const Icon = KIND_ICON[item.kind];
  const price = copy.price(item.price.currency, item.price.amount);
  const name = copy.itemName(item.itemId);
  const need = state.kind === "short" ? copy.need(item.price.currency, state.need) : "";
  const silhouette = state.kind === "tier_locked";
  const home = state.kind === "buy" || state.kind === "short" ? state.home : null;
  return <li data-shop-item={item.itemId} className={cn("flex gap-3 rounded-xl border p-3", silhouette && "border-dashed")}>
    <span aria-hidden className={cn("flex size-12 shrink-0 items-center justify-center rounded-lg bg-[#17142e]", silhouette ? "text-[#47426b]" : "text-[#ffb454]")}>
      <Icon className="size-6" />
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <h4 className={cn("break-words font-medium", silhouette && "text-muted-foreground")}>
        {name}{silhouette && <span className="sr-only"> · {copy.notYet}</span>}
      </h4>
      <p className="text-xs text-muted-foreground">{copy.kinds[item.kind]} · {copy.goesOn(copy.spots[item.spot] ?? item.spot)}</p>
      {item.kind === "helper" && <p className="text-xs">{copy.helperNote}</p>}
      {home?.kind === "area" && !home.open && <p className="text-xs text-muted-foreground">{copy.waitsIn(copy.areas[home.area], home.opensAt)}</p>}
      <div className="mt-1 flex flex-wrap items-center gap-x-3">
        {state.kind === "buy" && <Button type="button" disabled={locked} aria-label={copy.forItem(copy.buyFor(price), name)} onClick={() => onBuy(item)}>{copy.buyFor(price)}</Button>}
        {state.kind === "short" && <Button type="button" variant="outline" disabled aria-label={copy.forItem(need, name)}>{need}</Button>}
        {state.kind === "tier_locked" && <p className="text-sm">
          <span className="font-mono tabular-nums">{price}</span> · {state.soon ? copy.arrivesSoon(state.tier) : copy.arrives(state.tier, state.level)}
        </p>}
        {state.kind === "owned" && <>
          <span className="text-sm font-medium text-primary">{copy.owned}</span>
          <Button type="button" variant="ghost" aria-label={copy.forItem(copy.showMe, name)} onClick={() => onShow(item)}>{copy.showMe}</Button>
        </>}
      </div>
    </div>
  </li>;
}
