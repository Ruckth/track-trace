import { PlayCircle } from "lucide-react";
import { SmallPicture } from "@/components/small-picture";
import type { MediaItem } from "@/lib/types";

const SHOWN = 4;

/** The first files as small pictures, beside words that already count them. */
export function MediaThumbs({ media }: { media: Pick<MediaItem, "key" | "type" | "url">[] }) {
  return <span aria-hidden data-media-thumbs className="flex shrink-0 gap-1">{media.slice(0, SHOWN).map(file => file.type.startsWith("image/")
    ? <SmallPicture key={file.key} url={file.url} width={32} height={32} loading="lazy" className="size-8 rounded-md bg-muted object-cover" />
    : <span key={file.key} className="grid size-8 place-items-center rounded-md bg-muted text-muted-foreground"><PlayCircle className="size-4" /></span>)}</span>;
}
