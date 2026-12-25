import { useRef, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { BOLTS_PER_TOKEN, RATE_VERSION, type CatalogueItem } from "../../../shared/shop-rules";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Section } from "@/components/ui/section";
import { cn } from "@/lib/utils";
import { ItemCard } from "./item-card";
import { useShopCopy } from "./shop-copy";
import { FailureNote, useConfirmRequest } from "./store-request";
import type { StoreActions, StoreCard, StoreFailure } from "./store-view";
import { clampSwap, MAX_SWAP, QUICK_PICKS, swapState } from "./token-view";

/** Swap Bolts for Arcade tokens (one way), then the three cabinet things priced in tokens. */
export function TokenTab({ staffId, bolts, cards, locked, exchange, onBuy, onShow, onFailure }: {
  staffId: string;
  bolts: number;
  cards: StoreCard[];
  /** The catalogue or the rate is newer on the server: nothing can be swapped or bought until a reload. */
  locked: boolean;
  exchange: StoreActions["exchangeTokens"];
  onBuy: (item: CatalogueItem) => void;
  onShow: (item: CatalogueItem) => void;
  onFailure: (failure: StoreFailure) => void;
}) {
  const copy = useShopCopy();
  const [draft, setDraft] = useState("1");
  const swap = swapState(bolts, Number(draft));
  const set = (tokens: number) => setDraft(String(clampSwap(tokens)));
  const [confirmation, setConfirmation] = useState<{ retry: boolean } | null>(null);
  const count = useRef<HTMLInputElement>(null);
  const swapButton = useRef<HTMLButtonElement>(null);
  const request = useConfirmRequest(staffId, onFailure);
  const intent = `tokens:${swap.tokens}`;
  const retrying = request.hasPending(intent);
  const confirm = async () => {
    const { tokens } = swap;
    const receipt = await request.run(intent, RATE_VERSION, ({ requestId, version }) =>
      exchange({ requestId, tokens, expectedRateVersion: version }));
    if (!receipt) return;
    setConfirmation(null);
    toast.success(copy.swapped(receipt.tokens));
  };
  return <div className="flex flex-col gap-4">
    <section aria-labelledby="shop-swap" className="flex flex-col gap-3">
      <h3 id="shop-swap" className="text-lg font-semibold">{copy.arcadeTokens}</h3>
      <p className="text-sm">{copy.tokensBody}</p>
      <p className="font-mono text-sm tabular-nums">{copy.rate(BOLTS_PER_TOKEN)}</p>
      <Section className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <IconButton variant="outline" label={copy.fewer} disabled={swap.tokens <= 1} onClick={() => set(swap.tokens - 1)}><Minus aria-hidden /></IconButton>
          <label htmlFor="shop-token-count" className="sr-only">{copy.tokensToGet}</label>
          <input ref={count} id="shop-token-count" type="number" inputMode="numeric" min={1} max={MAX_SWAP} step={1} value={draft}
            onChange={event => setDraft(event.target.value)} onBlur={() => set(swap.tokens)}
            className="h-control w-20 rounded-lg border border-input bg-transparent px-2 text-center font-mono tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <IconButton variant="outline" label={copy.more} disabled={swap.tokens >= MAX_SWAP} onClick={() => set(swap.tokens + 1)}><Plus aria-hidden /></IconButton>
          <div role="group" aria-label={copy.quickPicks} className="flex gap-2 sm:ml-2">
            {QUICK_PICKS.map(tokens => <IconButton key={tokens} variant="outline" label={copy.tokens(tokens)}
              aria-pressed={swap.tokens === tokens} className={cn("font-mono", swap.tokens === tokens && "chosen-line border-primary font-semibold text-primary")}
              onClick={() => set(tokens)}>{tokens}</IconButton>)}
          </div>
        </div>
        {!swap.canAny && !retrying && <p className="text-sm text-muted-foreground">{copy.needFirstToken(BOLTS_PER_TOKEN)}</p>}
        <Button ref={swapButton} type="button" className="self-start" disabled={locked || (!swap.canSwap && !retrying)} onClick={() => { request.clear(); setConfirmation({ retry: retrying }); }}>
          {retrying ? copy.retrySwap(swap.tokens) : swap.canSwap ? copy.swapFor(swap.cost, swap.tokens) : copy.need("bolts", swap.need)}
        </Button>
      </Section>
    </section>
    <section aria-labelledby="shop-cabinet" className="flex flex-col gap-2">
      <h3 id="shop-cabinet" className="text-sm font-semibold">{copy.cabinetThings}</h3>
      <ul className="grid gap-3 sm:grid-cols-2">
        {cards.map(card => <ItemCard key={card.item.itemId} card={card} locked={locked} onBuy={onBuy} onShow={onShow} />)}
      </ul>
    </section>
    <AlertDialog open={confirmation !== null} onOpenChange={open => { if (!open) setConfirmation(null); }}
      title={confirmation?.retry ? copy.retrySwap(swap.tokens) : copy.confirmSwap(swap.cost, swap.tokens)} description={copy.noSwapBack}
      confirmLabel={request.failure ? copy.tryAgain : copy.swap} onConfirm={() => void confirm()} keepOpen busy={request.busy} confirmDisabled={locked} confirmVariant="default"
      // A swap can leave too few Bolts for the same amount, which disables the Swap button.
      finalFocus={() => swapButton.current?.disabled === false ? swapButton.current : count.current}>
      <FailureNote failure={request.failure} />
    </AlertDialog>
  </div>;
}
