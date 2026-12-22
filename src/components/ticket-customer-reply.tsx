import { MessageCircle } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";
import type { TicketSummary } from "../../shared/ticket-contracts";

type Replied = Pick<TicketSummary, "latestReply" | "lifecycle" | "status" | "openAsks">;

/** The customer had the last word, so the next step is with the team. */
export function customerReplied(item: Replied) {
  return item.lifecycle === "active" && item.status !== "done" && (item.latestReply?.role === "customer"
    || item.status === "waiting" && !item.openAsks?.length && item.latestReply?.answeredCustomerRequest === true);
}

export function TicketCustomerReply({ item }: { item: Replied }) {
  const { t } = useI18n();
  return customerReplied(item) && <Chip tone="primary" icon={MessageCircle}>{t("threadCustomerReplied")}</Chip>;
}
