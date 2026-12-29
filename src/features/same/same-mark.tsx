import { Users } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";

/** A row's Ticket shares its problem, with how many customers. Staff rows only carry it. */
export function SameMark({ same }: { same?: { customers: number } }) {
  const { language } = useI18n();
  const count = same?.customers;
  const said = language === "th" ? `ปัญหาเดียวกันกับลูกค้า ${count} ราย` : `Same problem, ${count} customers`;
  return !!same && <Chip icon={Users} title={said}><span aria-hidden>{count || ""}</span><span className="sr-only">{said}</span></Chip>;
}
