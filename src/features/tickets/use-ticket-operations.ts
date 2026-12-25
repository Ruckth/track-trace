import { useRouter } from "@tanstack/react-router";
import { statusMeta } from "@/components/ticket-status";
import { APP_PATHS } from "@/lib/app-routes";
import { localizeError, useI18n } from "@/lib/i18n";
import { toast } from "sonner";
import { useShopRewardReader } from "@/features/shop/adapters/reward-reader";
import { rewardCopy } from "@/features/shop/reward-copy";
import { useTicketAdapter } from "./adapter";
import { createOperationNotices, type RewardNotices } from "./operation-notices";
import { ticketOperations } from "./operations";

type Translate = ReturnType<typeof useI18n>["t"];

/** Success notices with an Undo bound to the exact change that produced them. */
export function operationNotices(t: Translate, reward?: RewardNotices) {
  return createOperationNotices(toast, { message: (message, status) => t(status ? statusMeta(status).labelKey : message), undo: t("undo"), failure: error => localizeError(error, t) }, reward);
}

export function useTicketOperations() {
  const adapter = useTicketAdapter();
  const { t, language } = useI18n();
  const read = useShopRewardReader();
  const router = useRouter();
  // The shop is a dialog over the workspace, so keep the workspace's search.
  const openShop = () => void router.navigate({ to: APP_PATHS.staffShop, search: true, state: true, resetScroll: false });
  return ticketOperations(adapter, operationNotices(t, { read, copy: rewardCopy[language], openShop }));
}
