import { Loader2Icon } from "lucide-react"

import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** Announces the translated loading state. Pass aria-hidden beside written text; use Loading for a whole region. */
function Spinner({ className, "aria-hidden": hidden, ...props }: React.ComponentProps<"svg">) {
  const { t } = useI18n()
  return (
    <Loader2Icon
      {...(hidden ? { "aria-hidden": true } : { role: "status", "aria-label": t("syncing") })}
      className={cn("size-4 shrink-0 animate-spin motion-reduce:animate-none", className)}
      {...props}
    />
  )
}

export { Spinner }
