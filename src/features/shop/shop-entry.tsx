import { lazy, Suspense, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { useShopActions, useShopChipProgress, useShopProgress, useShopStoreActions } from "./adapters/convex";
import { LevelChip } from "./level-chip";
import { useShopCopy } from "./shop-copy";
import { staleStore, type StaleCode, type StoreActions, type StoreFailure } from "./store-view";

// The scene, its CSS and the paintings load with the first visit, not with the workspace.
const ShopPage = lazy(() => import("./shop-page").then(module => ({ default: module.ShopPage })));

/** The nav chip. Nothing while loading or for a session without a named staff record. */
export function ShopChip({ onOpen }: { onOpen: () => void }) {
  const progress = useShopChipProgress();
  return progress ? <LevelChip progress={progress} onOpen={onOpen} /> : null;
}

/** The /staff/shop route: a full-screen dialog over the mounted workspace. Without `onCreateTicket` only "Go to Tickets" shows. */
export function ShopDialog({ open, staffId, onClose, onCreateTicket }: { open: boolean; staffId: string; onClose: () => void; onCreateTicket?: () => void }) {
  const progress = useShopProgress(open);
  const actions = useShopActions();
  const store = useShopStoreActions();
  const { copy } = useShopCopy();
  // Keep server refusals and saves while the staff member closes or reopens any shop dialog.
  const [told, setTold] = useState<StaleCode | null>(null);
  const [pendingOut, setPendingOut] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const saving = useRef(new Map<string, boolean>());
  const onStoreFailure = ({ code }: StoreFailure) => {
    if (code === "CATALOGUE_CHANGED" || code === "RATE_CHANGED") setTold(code);
  };
  const setItemOut = async (args: Parameters<StoreActions["setOut"]>[0]) => {
    if (saving.current.has(args.itemId)) return;
    saving.current.set(args.itemId, args.out);
    setPendingOut(new Map(saving.current));
    try {
      await store.setOut(args);
    } finally {
      saving.current.delete(args.itemId);
      setPendingOut(new Map(saving.current));
    }
  };
  if (!open) return null;
  const loading = <Loading />;
  return <Dialog open placement="fullscreen" clearHeader onOpenChange={onClose} title={copy.title}>
    {progress === undefined ? loading : progress === null ? <p>{copy.unavailable}</p> : <Suspense fallback={loading}>
      <ShopPage progress={progress} onCreateTicket={onCreateTicket} onGoToTickets={onClose}
        onSetCharacter={characterId => actions.setCharacter({ characterId })} onMarkSeen={level => actions.markSeen({ level })}
        store={{ staffId, actions: store, stale: staleStore(progress, told), onFailure: onStoreFailure, pendingOut, setItemOut }} />
    </Suspense>}
  </Dialog>;
}
