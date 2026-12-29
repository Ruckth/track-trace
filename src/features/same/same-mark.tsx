import { Users } from "lucide-react";
import { Chip } from "@/components/ui/chip";
import { useI18n } from "@/lib/i18n";

/** A row's Ticket shares its problem, with how many customers. Staff rows only carry it. */
export function SameMark({ same }: { same?: { customers?: number } }) {
  const { language } = useI18n();
  return !!same && <Chip icon={Users}><span className="sr-only">{language === "th" ? "ปัญหาเดียวกัน " : "Same problem "}{same.customers && (language === "th" ? "ลูกค้า " : "customers ")}</span>{same.customers}</Chip>;
}
