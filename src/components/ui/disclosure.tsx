import { useId, useState, type ReactNode, type Ref } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * A titled part of a page that starts folded. It is a native details element, so the
 * browser handles the keyboard and find-in-page. Pass `open` and `onOpenChange` to
 * control it, for example to ask before closing.
 */
export function Disclosure({ title, detail, icon, aside, boxed = false, lazy = false, defaultOpen = false, open, onOpenChange, summaryRef, className, bodyClassName, children }: {
  title: ReactNode;
  /** A second line under the title, such as the current choice. */
  detail?: ReactNode;
  icon?: ReactNode;
  /** At the end of the title line, such as small pictures of what is inside. */
  aside?: ReactNode;
  /** Its own border, for one that stands alone. Leave it off inside a divided list. */
  boxed?: boolean;
  /** Mounts the content on first open and keeps it, for content that loads data. */
  lazy?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  summaryRef?: Ref<HTMLElement>;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}) {
  const [opened, setOpened] = useState(defaultOpen);
  const controlled = open !== undefined;
  return <details data-slot="disclosure" open={controlled ? open : defaultOpen}
    onToggle={event => {
      const next = event.currentTarget.open;
      if (next) setOpened(true);
      if (next !== open) onOpenChange?.(next);
    }}
    className={cn("min-w-0 [&[open]>summary>[data-chevron]]:rotate-180", boxed && "rounded-xl border border-border/60", className)}>
    <summary ref={summaryRef} onClick={controlled ? event => { event.preventDefault(); onOpenChange?.(!open); } : undefined}
      className={cn("flex min-h-control cursor-pointer list-none items-center gap-2 rounded-lg py-1 text-control font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring [&::-webkit-details-marker]:hidden [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-muted-foreground", boxed && "px-3")}>
      {icon}
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{title}{detail && <span className="block text-xs font-normal text-muted-foreground">{detail}</span>}</span>
      {aside}
      <ChevronDown data-chevron aria-hidden className="transition-transform motion-reduce:transition-none" />
    </summary>
    {(!lazy || opened || open) && <div className={cn(boxed ? "px-3 pb-3" : "pb-3", bodyClassName)}>{children}</div>}
  </details>;
}

/**
 * Folded parts that share one line: a row of titles, and the open one below it. Each part
 * mounts on first open and is kept, so a half-filled form survives a look at another part.
 */
export function DisclosureRow({ parts, className, children }: {
  parts: { id: string; title: string; icon?: ReactNode; content: ReactNode }[]; className?: string;
  /** At the end of the line, for one action that needs no part of its own. */
  children?: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState<string>();
  const [visited, setVisited] = useState<string[]>([]);
  return <div className={className}>
    <div className="flex flex-wrap items-center gap-x-1">
      {parts.map(part => <Button key={part.id} type="button" variant="ghost" size="sm" className={cn("text-muted-foreground", open === part.id && "chosen-line text-foreground")}
        aria-expanded={open === part.id} aria-controls={`${id}-${part.id}`} onClick={() => {
          setOpen(open === part.id ? undefined : part.id);
          if (!visited.includes(part.id)) setVisited([...visited, part.id]);
        }}>{part.icon}{part.title}</Button>)}
      {children}
    </div>
    {parts.map(part => <div key={part.id} id={`${id}-${part.id}`} hidden={open !== part.id} className="pt-2">
      {visited.includes(part.id) && part.content}
    </div>)}
  </div>;
}
