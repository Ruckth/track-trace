import { useI18n } from "@/lib/i18n";
import { useOffline } from "./adapters/connection";

/** Why sending takes so long. It goes on by itself, so there is nothing to press. Files do not resume after a break, so nothing is promised for them. */
export function StalledNote({ uploading }: { uploading: boolean }) {
  const { t } = useI18n();
  return t(useOffline() && !uploading ? "sendOffline" : "sendSlow");
}
