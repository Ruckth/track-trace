import { useEffect, useState } from "react";
import { smallCopy } from "@/lib/send-media";
import { cn } from "@/lib/utils";

/** A photo that is not sent yet, drawn from a small copy: ten full photos would take more memory than some phones have. */
export function PendingPicture({ file, fallback, className }: { file: File; /** The address of the full photo, for a file that cannot be made small here. */ fallback: string; className?: string }) {
  const [small, setSmall] = useState<string>();
  useEffect(() => {
    let open = true, url: string | undefined;
    void smallCopy(file, file.type).then(copy => copy && open ? url = URL.createObjectURL(copy) : undefined, () => undefined).then(made => { if (open) setSmall(made ?? fallback); });
    return () => { open = false; if (url) URL.revokeObjectURL(url); };
  }, [file, fallback]);
  return <span className={cn("block overflow-hidden rounded-lg bg-muted", className)}>{small && <img src={small} alt="" className="size-full object-cover" />}</span>;
}
