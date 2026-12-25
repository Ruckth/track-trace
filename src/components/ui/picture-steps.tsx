import { ArrowRight, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export type PictureStep = { icon: LucideIcon; label: string };

/**
 * How something works, as a row of pictures with two or three words under each.
 * Use it in place of an introduction. `note` is one short line for what a picture cannot say.
 */
export function PictureSteps({ steps, note, className }: { steps: readonly PictureStep[]; note?: ReactNode; className?: string }) {
  return <div data-slot="picture-steps" className={cn("w-full min-w-0 max-w-md", className)}>
    <ol className="flex items-start">
      {steps.map(({ icon: Icon, label }, index) => <Fragment key={label}>
        {index > 0 && <li aria-hidden role="presentation" className="flex h-10 shrink-0 items-center text-muted-foreground"><ArrowRight className="size-4" /></li>}
        <li className="flex min-w-0 flex-1 flex-col items-center gap-1 px-1 text-center">
          <span aria-hidden className="grid size-10 place-items-center text-primary"><Icon className="size-6" /></span>
          <span className="text-balance text-xs font-medium leading-4 [overflow-wrap:anywhere]">{label}</span>
        </li>
      </Fragment>)}
    </ol>
    {note && <p className="mt-2 text-center text-xs text-muted-foreground [overflow-wrap:anywhere]">{note}</p>}
  </div>;
}
