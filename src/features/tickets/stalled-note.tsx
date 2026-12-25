import { useI18n } from "@/lib/i18n";
import { useOffline } from "./adapters/connection";

/** Why sending takes so long. It goes on by itself, so there is nothing to press. */
export function StalledNote() {
  const { t } = useI18n();
  return t(useOffline() ? "sendOffline" : "sendSlow");
}
