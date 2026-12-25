import { createElement, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

type SectionTag = "div" | "section" | "article" | "form" | "fieldset" | "ul" | "li" | "dl";
type Props<Tag extends SectionTag> = Omit<ComponentProps<Tag>, "as"> & { as?: Tag };

/** A part of a page or dialog. A thin line sets it off from what comes before it; it has no box and no background. */
export function Section<Tag extends SectionTag = "div">({ as, className, ...props }: Props<Tag>) {
  return createElement<{ className: string }>(as ?? "div", { ...props, className: cn("border-t pt-3 first:border-t-0 first:pt-0", className) });
}

/** A list with a thin line between its rows. Give each row its own padding. */
export function Rows<Tag extends SectionTag = "ul">({ as, className, ...props }: Props<Tag>) {
  return createElement<{ className: string }>(as ?? "ul", { ...props, className: cn("divide-y border-y empty:hidden", className) });
}
