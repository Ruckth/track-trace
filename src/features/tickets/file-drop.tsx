import { Images } from "lucide-react";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { carriesFiles, openPlaces, placeAt, QUIET_MS, readFiles, whyNot, type DropPlace, type DropProblem } from "@/lib/file-drop";
import { mediaUxCopy } from "@/lib/media-ux-copy";
import { cn } from "@/lib/utils";

/** The sign over one part of the page, while files are over it. */
type Sign = { label: string; look?: DropPlace["look"]; aimed: boolean; problem?: DropProblem; top: number; left: number; width: number; height: number };

function signOf([element, place]: [Element, DropPlace], aimed: Element | undefined, items: DataTransferItemList): Sign {
  const box = element.getBoundingClientRect(), top = Math.max(0, box.top), left = Math.max(0, box.left);
  return { label: place.label, look: place.look, aimed: element === aimed, problem: whyNot(place, items), top, left,
    width: Math.min(innerWidth, box.right) - left, height: Math.min(innerHeight, box.bottom) - top };
}

/** Catches every file dropped on the page: the part under it takes it, and beside one the browser does not open it. */
export function FileDrop() {
  const { language } = useI18n();
  const copy = mediaUxCopy(language);
  const [signs, setSigns] = useState<Sign[]>([]);
  useEffect(() => {
    // A picture dragged from our own page can look like a file.
    let fromInside = false, shown = "", quiet: ReturnType<typeof setTimeout> | undefined;
    const show = (next: Sign[]) => {
      const now = JSON.stringify(next);
      if (now !== shown) { shown = now; setSigns(next); }
    };
    const hide = () => { clearTimeout(quiet); show([]); };
    const start = () => { fromInside = true; };
    const end = () => { fromInside = false; };
    const over = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      const { items } = event.dataTransfer!, aimed = fromInside ? undefined : placeAt(event.target);
      event.dataTransfer!.dropEffect = aimed && !whyNot(aimed.place, items) ? "copy" : "none";
      if (fromInside) return;
      show(openPlaces().map(place => signOf(place, aimed?.element, items)).filter(sign => sign.width > 0 && sign.height > 0 && (sign.look !== "row" || sign.aimed)));
      clearTimeout(quiet);
      quiet = setTimeout(hide, QUIET_MS);
    };
    const drop = (event: DragEvent) => {
      if (!carriesFiles(event)) return;
      event.preventDefault();
      hide();
      if (!fromInside) placeAt(event.target)?.place.take(readFiles(event.dataTransfer!));
    };
    const listeners = { dragstart: start, dragend: end, dragenter: over, dragover: over, drop };
    for (const [name, listener] of Object.entries(listeners)) window.addEventListener(name, listener as EventListener);
    return () => {
      clearTimeout(quiet);
      for (const [name, listener] of Object.entries(listeners)) window.removeEventListener(name, listener as EventListener);
    };
  }, []);
  // Rows that take no files turn pale meanwhile.
  const over = signs.length > 0;
  useEffect(() => {
    document.documentElement.toggleAttribute("data-files-over", over);
    return () => document.documentElement.removeAttribute("data-files-over");
  }, [over]);
  return <>
    {/* Says that the page is ready to take files. */}
    <span hidden data-slot="file-drop" />
    {signs.map(({ label, look, aimed, problem, ...box }) => <div key={look ?? label} aria-hidden data-slot="drop-sign" data-aimed={aimed || undefined} data-problem={problem} data-look={look}
      className={cn("pointer-events-none fixed z-[70]", look === "row" ? "p-[3px]" : "bg-background/95", !look ? "p-3" : look === "bar" && "p-1.5")} style={box}>
      <div className={cn("flex size-full items-center justify-center outline-dashed outline-2 -outline-offset-2 text-center", look ? "gap-2 rounded-xl" : "flex-col gap-1 rounded-2xl",
        problem ? "outline-destructive" : aimed ? cn("outline-primary", look !== "row" && "ring-4 ring-primary/25") : "outline-primary/50")}>
        {look === "row" ? problem && <p className="rounded-full bg-background px-2 text-sm font-semibold">{copy.dropProblem[problem]}</p> : <>
          <Images className={cn(look ? "size-5" : "mb-1.5 size-8", problem ? "text-destructive" : "text-primary")} />
          <p className={cn("font-semibold", look && "text-sm")}>{problem ? copy.dropProblem[problem] : label}</p>
        </>}
        {!problem && !look && <p className="text-sm text-muted-foreground">{copy.dropHint}</p>}
      </div>
    </div>)}
  </>;
}
