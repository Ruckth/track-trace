import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";

/** A problem that came back, and how many times. */
export function AgainMark({ times }: { times?: number }) {
  const { language } = useI18n();
  return !!times && <Chip tone="amber">{language === "th" ? "เป็นซ้ำ" : "Again"}{times > 1 && ` ×${times}`}</Chip>;
}
