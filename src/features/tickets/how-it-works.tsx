import { CircleCheck, Send, UsersRound } from "lucide-react";
import { PictureSteps } from "@/components/ui/picture-steps";
import { useI18n } from "@/lib/i18n";

/** What happens to an issue, for a customer who has not sent one yet. Loaded only then. */
export function HowItWorks() {
  const { t } = useI18n();
  return <PictureSteps steps={[{ icon: Send, label: t("howStepSend") }, { icon: UsersRound, label: t("howStepWork") }, { icon: CircleCheck, label: t("howStepCheck") }]} />;
}
