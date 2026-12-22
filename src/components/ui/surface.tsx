import { createElement, type ComponentProps } from "react";
import { cn } from "@/lib/utils";

const levels = {
  /** A page section that sits directly on the canvas. */
  panel: "aurora-panel p-3 sm:p-4",
  /** A group inside a panel or dialog. */
  inset: "aurora-inset rounded-xl p-3",
  /** Rows split by lines. Give each row its own padding. */
  list: "aurora-inset divide-y divide-border/60 overflow-hidden rounded-xl",
};

type SurfaceTag = "div" | "section" | "article" | "aside" | "form" | "fieldset" | "ul" | "li" | "dl" | "main";

/** The three background levels. The glass classes stay in here, so one edit restyles every box. */
export function Surface<Tag extends SurfaceTag = "div">({ as, level = "inset", className, ...props }: Omit<ComponentProps<Tag>, "as"> & {
  as?: Tag;
  level?: keyof typeof levels;
}) {
  return createElement<{ className: string }>(as ?? "div", { ...props, className: cn(levels[level], className) });
}
