import { useState, type ComponentProps } from "react";
import { smallPictureUrl } from "@/lib/small-picture";

/** A decorative small copy of a photo. The photo itself stands in when there is no small copy. */
export function SmallPicture({ url, ...props }: Omit<ComponentProps<"img">, "src" | "alt" | "onError"> & { url: string }) {
  const [without, setWithout] = useState<string>();
  return <img {...props} alt="" src={without === url ? url : smallPictureUrl(url)} onError={() => setWithout(url)} />;
}
