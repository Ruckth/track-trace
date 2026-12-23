import { CircleCheckBig, FileText, SearchCheck, type LucideIcon } from "lucide-react";

const ICONS: Record<string, LucideIcon> = { result: CircleCheckBig, check: SearchCheck };

/** One picture per kind of page, so a list can be read without its words. */
export const pageIcon = (template: string | undefined) => ICONS[template ?? ""] ?? FileText;
