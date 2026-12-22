import type { ReactElement } from "react";
import { Tooltip } from "@base-ui/react/tooltip";

/** Every button hint shares one popup, so long lists of icon buttons stay cheap. */
const hints = Tooltip.createHandle<string>();

export function HintTrigger({ hint, render }: { hint: string; render: ReactElement }) {
  return <Tooltip.Trigger handle={hints} payload={hint} render={render} />;
}

/** Mounted once beside the app. Without it, buttons still work and only the hint is missing. */
export function HintHost() {
  // A hint only repeats its button's name, so the pointer passes through it to the row underneath.
  return <Tooltip.Root handle={hints} disableHoverablePopup onOpenChange={(_open, details) => {
    // Escape should also reach the dialog or menu around the button.
    if (details.reason === "escape-key") details.allowPropagation();
  }}>
    {({ payload }) => <Tooltip.Portal>
      <Tooltip.Positioner side="bottom" sideOffset={4} collisionPadding={8} className="isolate z-[70]">
        <Tooltip.Popup data-slot="hint" className="aurora-popover max-w-xs rounded-md px-2 py-1 text-xs [overflow-wrap:anywhere] text-popover-foreground transition-opacity data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 motion-reduce:transition-none">
          {payload}
        </Tooltip.Popup>
      </Tooltip.Positioner>
    </Tooltip.Portal>}
  </Tooltip.Root>;
}
