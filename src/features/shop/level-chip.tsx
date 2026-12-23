import type { ShopChipProgress } from "../../../shared/shop-contracts";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress";
import { useShopEntryCopy } from "./shop-entry-copy";
import { chipState } from "./shop-view";

export function ShutterIcon({ className }: { className?: string }) {
  return <svg viewBox="0 0 16 16" shapeRendering="crispEdges" fill="currentColor" className={className} aria-hidden>
    <path d="M1 1h14v3H1zM2 4h1v12H2zM13 4h1v12h-1zM3 5h10v1H3zM3 7h10v1H3zM3 9h10v1H3zM3 11h10v1H3zM3 13h10v1H3z" />
  </svg>;
}

/** The staff nav chip: a shutter and "Shop" while closed, then "Lv N" with an EXP bar. Never Bolts. */
export function LevelChip({ progress, onOpen }: { progress: ShopChipProgress; onOpen: () => void }) {
  const copy = useShopEntryCopy();
  const chip = chipState(progress);
  // No aria-label: the accessible name starts with the visible text, so voice control can say "Lv 2".
  const detail = chip.kind === "closed" ? copy.chipClosed : copy.chipOpen(chip.level, chip.exp, chip.next) + (chip.fresh ? copy.somethingNew : "");
  const visible = chip.kind === "closed" ? copy.shop : copy.levelShort(chip.level);
  return <Button type="button" variant="ghost" className="relative shrink-0 gap-1.5 px-2" hint={visible + detail} onClick={onOpen}>
    {chip.kind === "closed" ? <>
      <ShutterIcon className="!size-5" /><span className="max-sm:sr-only">{copy.shop}</span>
    </> : <span className="flex w-9 flex-col gap-1">
      <span className="text-xs font-semibold leading-none tabular-nums">{copy.levelShort(chip.level)}</span>
      <ProgressBar value={chip.percent} className="h-1" aria-hidden />
    </span>}
    <span className="sr-only">{detail}</span>
    {chip.kind === "open" && chip.fresh && <span aria-hidden className="absolute right-1 top-1.5 size-2 rounded-full bg-primary ring-2 ring-background" />}
  </Button>;
}
