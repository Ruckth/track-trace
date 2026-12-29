import { PlayCircle } from "lucide-react";
import { useState, type ComponentProps, type SyntheticEvent } from "react";
import { smallPictureUrl } from "@/lib/small-picture";
import { cn } from "@/lib/utils";

/** White behind a picture that has arrived, or black words on a clear background are gone on a dark page. */
export const onPaper = (event: SyntheticEvent<HTMLImageElement>) => { event.currentTarget.style.backgroundColor = "#fff"; };

/** A decorative small copy of a photo or a still from a video. Without one, the photo itself stands in, and a video shows nothing. */
export function SmallPicture({ url, video, ...props }: Omit<ComponentProps<"img">, "src" | "alt" | "onLoad" | "onError"> & { url: string; video?: boolean }) {
  const [without, setWithout] = useState<string>();
  const small = smallPictureUrl(url);
  if (video && (without === url || small === url)) return null;
  return <img {...props} alt="" src={without === url ? url : small} onLoad={onPaper} onError={() => setWithout(url)} />;
}

/** A video in a list: a still from it under a play sign. `still` is one that is here already. */
export function VideoStill({ url, still, className }: { url: string; still?: string; className?: string }) {
  return <span aria-hidden className={cn("relative grid shrink-0 place-items-center overflow-hidden bg-black text-white", className)}>
    {still ? <img src={still} alt="" className="absolute inset-0 size-full object-cover opacity-70" />
      : <SmallPicture video url={url} loading="lazy" className="absolute inset-0 size-full object-cover opacity-70" />}
    <PlayCircle className="relative size-4" />
  </span>;
}
