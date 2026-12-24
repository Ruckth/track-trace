import { CircleCheckBig, FileText, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = { result: CircleCheckBig };

/** One picture per kind of page, so a list can be read without its words. */
export const pageIcon = (template: string | undefined) => ICONS[template ?? ""] ?? FileText;
