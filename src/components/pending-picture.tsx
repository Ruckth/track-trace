import { ImageOff, PlayCircle } from "lucide-react";
import { useState } from "react";
import { onPaper } from "@/components/small-picture";
import { usePendingCopy } from "@/lib/local-copies";
import type { PendingMedia } from "@/lib/types";
import { cn } from "@/lib/utils";

/** A photo or video that is not sent yet, drawn from a small copy: ten full photos would take more memory than some phones have. */
export function PendingPicture({ item, className }: { item: PendingMedia; className?: string }) {
  const small = usePendingCopy(item.previewUrl, item.file);
  /** Not every browser can show every kind, such as HEIC. */
  const [broken, setBroken] = useState<string>();
  return <span className={cn("relative block overflow-hidden rounded-lg", item.isVideo ? "bg-black" : "bg-muted", className)}>
    {small && small !== broken && <img src={small} alt="" draggable={false} onLoad={onPaper} onError={() => setBroken(small)} className="size-full object-cover" />}
    {small && small === broken && <ImageOff aria-hidden className="absolute inset-0 m-auto size-6 text-muted-foreground" />}
    {item.isVideo && <PlayCircle aria-hidden className="absolute inset-0 m-auto size-6 text-white" />}
  </span>;
}
