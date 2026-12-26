import { MapPin } from "lucide-react";
import { SmallPicture, VideoStill } from "@/components/small-picture";
import { useLocalCopy } from "@/lib/local-copies";
import type { MediaItem } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useChatCopy } from "./chat-copy";

const MOST = 4;
const columns = ["", "", "grid-cols-2", "grid-cols-[2fr_1fr]", "grid-cols-2"];

/**
 * The files of one message. Every number of files has a fixed shape, so nothing moves while the pictures load:
 * one is 4 to 3, two stand side by side, three are a large and two small ones, and from four on it is a square of four.
 */
export function PictureBlock({ files, notesOn, onOpen }: {
  files: MediaItem[];
  /** How many notes somebody put on a file. */
  notesOn?: (key: string) => number;
  /** Missing while they are on their way, and they are pale then. */
  onOpen?: (key: string) => void;
}) {
  const copy = useChatCopy();
  const shown = files.slice(0, MOST), more = files.length - shown.length;
  return <ul data-slot="pictures" className={cn("grid w-[15.5rem] max-w-full gap-[3px] overflow-hidden rounded-[.875rem]", !onOpen && "opacity-[.55]", columns[shown.length])}>
    {shown.map((file, index) => {
      const video = !file.type.startsWith("image/"), notes = notesOn?.(file.key) ?? 0, rest = index === MOST - 1 ? more : 0;
      return <li key={file.key} className={cn("relative min-w-0", shown.length === 1 ? "aspect-[4/3]" : shown.length === 3 && index === 0 ? "row-span-2" : "aspect-square")}>
        <button type="button" disabled={!onOpen} title={file.name || undefined} data-file={file.key}
          aria-label={[copy.file(video, index + 1, files.length), notes > 0 && copy.notes(notes), rest > 0 && copy.more(rest)].filter(Boolean).join(", ")}
          className="absolute inset-0 block bg-muted outline-none after:absolute after:inset-0 focus-visible:after:outline focus-visible:after:-outline-offset-4 focus-visible:after:outline-[3px] focus-visible:after:outline-ring"
          onClick={event => {
            // Safari gives a pressed button no focus, and the focus returns to where it was.
            event.currentTarget.focus({ preventScroll: true });
            onOpen?.(file.key);
          }}>
          <Picture file={file} video={video} />
          {(rest > 0 || notes > 0) && <span aria-hidden className="absolute bottom-[3px] end-[3px] inline-flex min-h-5 items-center gap-1 rounded-full bg-background px-1.5 text-xs font-semibold tabular-nums text-foreground">
            {rest > 0 ? `+${rest}` : <><MapPin className="size-3" />{notes}</>}
          </span>}
        </button>
      </li>;
    })}
  </ul>;
}

/** One that was sent from here has its small picture already, so nothing loads. */
function Picture({ file, video }: { file: MediaItem; video: boolean }) {
  const local = useLocalCopy(file.key, file.url);
  if (video) return <VideoStill url={file.url} still={local} className="size-full [&>svg]:size-9" />;
  if (local) return <img src={local} alt="" className="size-full object-cover" />;
  // Its small picture is being made, or only its key is left.
  return file.url && !file.url.startsWith("blob:") ? <SmallPicture url={file.url} loading="lazy" className="size-full object-cover" /> : null;
}
