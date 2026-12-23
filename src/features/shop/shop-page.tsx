import { useEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { ShopProgress } from "../../../shared/shop-contracts";
import type { CatalogueItem } from "../../../shared/shop-rules";
import { Button } from "@/components/ui/button";
import { ProgressBar } from "@/components/ui/progress";
import { cn } from "@/lib/utils";
import { CharacterPicker } from "./character-picker";
import { LevelUpBanner } from "./level-up-banner";
import { ItemSwitch, Wardrobe } from "./out-switch";
import { RoomDetailSheet } from "./room-detail";
import { areaStatus, useShopCopy } from "./shop-copy";
import { ShopScene } from "./shop-scene";
import { acknowledgeBanner, areaStates, currentBanner, levelPercent, NEW_RUN, roomDetail, storeTier, type MapArea } from "./shop-view";
import { StoreDialog } from "./store-dialog";
import { itemHome, staleStore, storeTabFor, type StaleCode, type StoreActions, type StoreFailure, type StoreTab } from "./store-view";

export type ShopPageProps = {
  progress: ShopProgress;
  onSetCharacter: (characterId: string) => Promise<unknown>;
  onMarkSeen: (level: number) => Promise<unknown>;
  /** Closes the shop and opens the Ticket composer. Absent when no Project can take a new Ticket. */
  onCreateTicket?: () => void;
  /** Closes the shop. */
  onGoToTickets: () => void;
  /** Lamp Post Supply: buying, Out / Put away and token swaps. Without it the shop has no store. */
  store?: {
    staffId: string;
    actions: StoreActions;
    /** What the server last refused: its prices or its rate had changed. */
    told: StaleCode | null;
    onFailure: (failure: StoreFailure) => void;
    pendingOut: ReadonlyMap<string, boolean>;
    setItemOut: (args: Parameters<StoreActions["setOut"]>[0]) => Promise<void>;
  };
};

/** The shutter shows down for a moment before a level-up rolls it up. */
const PLAY_DELAY_MS = 400;

function BoltIcon() {
  return <svg viewBox="0 0 12 12" className="size-4" aria-hidden><path fill="#ffb454" d="M3 1h6l3 5-3 5H3L0 6z" /><circle cx="6" cy="6" r="2" fill="#17142e" /></svg>;
}
function TokenIcon() {
  return <svg viewBox="0 0 12 12" className="size-4" aria-hidden><circle cx="6" cy="6" r="5.5" fill="none" stroke="#b3abd6" strokeWidth="1" /><circle cx="6" cy="6" r="2.2" fill="#b3abd6" /></svg>;
}

export function ShopPage({ progress, onSetCharacter, onMarkSeen, onCreateTicket, onGoToTickets, store }: ShopPageProps) {
  const copy = useShopCopy();
  const [room, setRoom] = useState<{ area: MapArea; open: boolean } | null>(null);
  const [picker, setPicker] = useState(progress.characterId === null);
  const [pickerKey, setPickerKey] = useState(0);
  // Banners acknowledged in this visit, ahead of the server's seenLevel.
  const [run, setRun] = useState(NEW_RUN);
  const banner = currentBanner(progress, run);
  const [started, setStarted] = useState(false);
  const playing = banner !== null;

  useEffect(() => {
    if (!playing || picker || started) return;
    const timer = setTimeout(() => setStarted(true), PLAY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [playing, picker, started]);

  const moment = started ? banner?.moment : undefined;
  const shownLevel = !banner ? progress.level : moment ? moment.level : Math.min(banner.moment.level - 1, progress.level);
  const acknowledge = (all: boolean) => {
    if (!banner) return;
    const next = acknowledgeBanner(banner, all);
    setRun(next.run);
    // A failed write only replays this banner on the next visit.
    void onMarkSeen(next.seen).catch(() => undefined);
    if (!next.ended) return;
    // Keep keyboard focus in the shop when the banner holding it goes away. Move it before the
    // banner unmounts: once the focused button is gone, the dialog would take focus to its top.
    if (document.activeElement?.closest("[data-shop-banner]")) document.querySelector<HTMLElement>('.shop-hit[tabindex="0"]')?.focus();
    setStarted(false);
  };

  const rows = areaStates(progress);
  const tier = storeTier(progress.level);
  const owed = progress.bolts < 0;
  const openRoom = (area: MapArea) => setRoom({ area, open: true });
  const openPicker = () => { setPickerKey(key => key + 1); setPicker(true); };
  // The store opens once the shop is open: the supply vehicle and the Store button, and the cabinet and jar for tokens.
  const [storeTab, setStoreTab] = useState<StoreTab | null>(null);
  const hasStore = store !== undefined && progress.opened;
  const openArea = (area: MapArea) => {
    const tab = hasStore ? storeTabFor(area) : null;
    if (tab) setStoreTab(tab); else openRoom(area);
  };
  const showItem = (item: CatalogueItem) => {
    setStoreTab(null);
    const home = itemHome(item, progress);
    if (home.kind === "character") openPicker(); else openRoom(home.area);
  };
  const detail = room && roomDetail(progress, room.area);
  // One shop dialog can open another (Show me, View in store) and unmount the button that opened
  // it, so each falls back to a shop control on close: never to the Ticket board behind the shop.
  const storeButton = useRef<HTMLButtonElement>(null);
  const characterButton = useRef<HTMLButtonElement>(null);
  const areaButton = (area: MapArea) => () => document.querySelector<HTMLElement>(`.shop-hit[data-area="${area}"]`);

  return <div className="flex flex-col gap-4">
    <div className="flex flex-col gap-3 rounded-xl bg-[#17142e] p-3 text-[#f1ecfc] sm:flex-row sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span className="shrink-0 rounded bg-[#ffb454] px-2 py-1 font-mono text-sm font-bold text-[#2a1a00]">
          {progress.opened ? copy.levelShort(progress.level) : copy.closed}
        </span>
        <ProgressBar value={progress.opened ? levelPercent(progress) : 0} aria-label={copy.expBar} aria-valuetext={copy.expOf(progress.exp, progress.opened ? progress.nextLevelAt : null)}
          className="h-2.5 min-w-16 flex-1 rounded-sm bg-white/10 [&>div]:bg-[#ffb454]" />
        <span className="shrink-0 font-mono text-sm tabular-nums">{copy.expOf(progress.exp, progress.opened ? progress.nextLevelAt : null)}</span>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-sm tabular-nums">
        <span className={cn("inline-flex items-center gap-1.5", owed && "text-[#ff9a8a]")} title={owed ? copy.owed(-progress.bolts) : undefined}>
          <BoltIcon />{copy.bolts(progress.bolts)}{owed && <span className="sr-only">. {copy.owed(-progress.bolts)}</span>}
        </span>
        <span className="inline-flex items-center gap-1.5 text-[#b3abd6]"><TokenIcon />{copy.tokens(progress.tokens)}</span>
        <div className="ml-auto flex gap-2 font-sans">
          {hasStore && <Button ref={storeButton} type="button" variant="outline" className="border-white/20 bg-transparent text-[#f1ecfc] hover:bg-white/10 hover:text-[#f1ecfc]" onClick={() => setStoreTab("sale")}>{copy.store}</Button>}
          <Button ref={characterButton} type="button" variant="outline" className="border-white/20 bg-transparent text-[#f1ecfc] hover:bg-white/10 hover:text-[#f1ecfc]" onClick={openPicker}>{copy.character}</Button>
        </div>
      </div>
    </div>

    <div>
      <div aria-live="polite" aria-atomic="true">
        {moment && banner && <div data-shop-banner className="mb-4">
          <LevelUpBanner moment={moment} index={banner.index} total={banner.total} onNext={() => acknowledge(false)} onSkipAll={() => acknowledge(true)} />
        </div>}
      </div>
      <ShopScene progress={progress} shownLevel={shownLevel} onOpenArea={openArea} onOpenTokens={hasStore ? () => setStoreTab("tokens") : undefined} />
    </div>

    {!progress.opened && <section aria-labelledby="shop-closed" className="flex flex-col gap-3 rounded-xl border p-4">
      <h2 id="shop-closed" className="text-lg font-semibold">{copy.closedHeading}</h2>
      <p>{copy.closedBody}</p>
      <div className="flex flex-wrap gap-2">
        {onCreateTicket && <Button type="button" onClick={onCreateTicket}>{copy.createTicket}</Button>}
        <Button type="button" variant={onCreateTicket ? "outline" : "default"} onClick={onGoToTickets}>{copy.goToTickets}</Button>
      </div>
      <p className="text-sm text-muted-foreground">{copy.private}</p>
    </section>}

    <p className="text-sm text-muted-foreground">{copy.helper}</p>

    <section aria-labelledby="shop-areas" className="flex flex-col gap-2">
      <h2 id="shop-areas" className="text-sm font-semibold">{copy.areasHeading}</h2>
      <ul className="divide-y divide-border/60 overflow-hidden rounded-xl border">
        {rows.map(row => <li key={row.area}>
          <button type="button" className="flex min-h-control w-full items-center gap-3 px-3 py-2 text-left hover:bg-field focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            onClick={() => openArea(row.area)}>
            <span className="min-w-0 flex-1 sm:flex sm:items-baseline sm:gap-3">
              <span className="block font-medium">{copy.areas[row.area]}</span>
              <span className={cn("block text-sm", row.open ? "text-primary" : "text-muted-foreground")}>{areaStatus(copy, row, tier)}</span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          </button>
        </li>)}
      </ul>
    </section>

    {room && detail && <RoomDetailSheet open={room.open} onOpenChange={open => setRoom({ ...room, open })} detail={detail} tier={tier} returnFocus={areaButton(room.area)}
      itemAction={store && (row => <ItemSwitch row={row} progress={progress} roomOpen={detail.open} pending={store.pendingOut.get(row.item.itemId)} onSetOut={store.setItemOut} />)}>
      {hasStore && detail.items.some(row => !row.owned) && <Button type="button" variant="outline" className="self-start"
        onClick={() => { setRoom({ ...room, open: false }); setStoreTab("sale"); }}>{copy.viewInStore}</Button>}
    </RoomDetailSheet>}
    <CharacterPicker key={pickerKey} open={picker} onOpenChange={setPicker} current={progress.characterId} onSave={onSetCharacter} returnFocus={() => characterButton.current}>
      {store && <Wardrobe progress={progress} pending={store.pendingOut} onSetOut={store.setItemOut} />}
    </CharacterPicker>
    {store && <StoreDialog staffId={store.staffId} tab={storeTab} onTabChange={setStoreTab} onClose={() => setStoreTab(null)} progress={progress}
      actions={store.actions} stale={staleStore(progress, store.told)} onFailure={store.onFailure} onShow={showItem} returnFocus={() => storeButton.current} />}
  </div>;
}
