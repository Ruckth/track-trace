import { MessageCircle } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";
import type { TicketSummary } from "../../shared/ticket-contracts";

export function TicketCustomerReply({ item }: {
  item: Pick<TicketSummary, "latestReply" | "lifecycle" | "status" | "openAsks">;
}) {
  const { t } = useI18n();
  if (item.lifecycle !== "active" || item.status === "done" || !(item.latestReply?.role === "customer" || item.status === "waiting" && !item.openAsks?.length && item.latestReply?.answeredCustomerRequest)) return null;
  return <Chip tone="primary" icon={MessageCircle}>{t("threadCustomerReplied")}</Chip>;
}
