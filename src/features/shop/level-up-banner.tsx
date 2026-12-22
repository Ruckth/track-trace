import { Button } from "@/components/ui/button";
import { useShopCopy } from "./shop-copy";
import type { Moment } from "./shop-view";

/** One level-up, shown inside the page's polite live region. "Skip all" appears while more are queued. */
export function LevelUpBanner({ moment, index, total, onNext, onSkipAll }: {
  moment: Moment;
  index: number;
  total: number;
  onNext: () => void;
  onSkipAll: () => void;
}) {
  const { copy } = useShopCopy();
  const lines = moment.level === 1 ? [copy.frontDeskOpened(moment.ticketRef), copy.levelLines[1]] : [copy.levelLines[moment.level]];
  return <div className="flex flex-col gap-3 rounded-xl border border-[#ffb454]/60 bg-[#231f45] p-4 text-[#f1ecfc] shadow-lg">
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        {total > 1 && <p className="text-xs text-[#b3abd6]">{copy.momentCount(index + 1, total)}</p>}
        <h2 className="font-mono text-lg font-bold text-[#ffb454]">{copy.levelHeading(moment.level)}</h2>
      </div>
      {index < total - 1 && <Button type="button" variant="ghost" className="shrink-0 text-[#f1ecfc] hover:bg-white/10 hover:text-[#f1ecfc]" onClick={onSkipAll}>{copy.skipAll}</Button>}
    </div>
    {lines.map(line => line && <p key={line}>{line}</p>)}
    <p className="text-sm text-[#b3abd6]">{copy.gift(copy.giftName(moment.gift))}</p>
    <Button type="button" className="self-start" onClick={onNext}>{copy.nice}</Button>
  </div>;
}
