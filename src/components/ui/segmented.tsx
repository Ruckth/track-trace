import type { KeyboardEvent, ReactNode } from "react";
import { HintTrigger } from "@/components/ui/hint";
import { cn } from "@/lib/utils";

type Segment<Value extends string> = {
  value: Value;
  label: string;
  /** A shorter visible word on phones. The full label stays the accessible name. */
  short?: string;
  /** Replaces the accessible name, for a label that is shortened everywhere. Start it with the words and count that show. */
  name?: string;
  hint?: string;
  icon?: ReactNode;
  /** Shown after the label. Phones show it only in a stacked group. */
  count?: ReactNode;
  lang?: string;
  /** It cannot be chosen right now. */
  disabled?: boolean;
};

/**
 * One choice out of a few, as pressed buttons in a named group.
 * Arrow keys, Home and End move between them; Enter or Space chooses.
 */
export function Segmented<Value extends string>({ label, value, onChange, options, fill = false, iconsOnPhone = false, stacked = false, followFocus = false, controls, className, ...props }: {
  /** The accessible name of the group. */
  label: string;
  value: Value;
  onChange: (value: Value) => void;
  options: readonly Segment<Value>[];
  /** Stretches the options over the full width. */
  fill?: boolean;
  /** Phones show only the icons. */
  iconsOnPhone?: boolean;
  /** Phones put the icon, label and count above each other, for five or more options. */
  stacked?: boolean;
  /** Arrow keys choose as they move, like tabs. Tab then stops once in the group. */
  followFocus?: boolean;
  /** The id of the region the choice changes. */
  controls?: string;
  className?: string;
  id?: string;
  "aria-describedby"?: string;
}) {
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const last = buttons.length - 1;
    if (index < 0) return;
    const next = event.key === "ArrowRight" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" ? (index === 0 ? last : index - 1)
      : event.key === "Home" ? 0 : event.key === "End" ? last : -1;
    if (next < 0) return;
    event.preventDefault();
    buttons[next].focus();
    if (followFocus) onChange(options[next].value);
  }
  return <div role="group" aria-label={label} onKeyDown={onKeyDown} {...props}
    className={cn("max-w-full", fill ? "flex" : "inline-flex", className)}>
    {options.map(({ value: option, label: text, short, name, hint, icon, count, lang, disabled }) => {
      const active = option === value;
      const button = <button key={option} type="button" lang={lang} data-value={option} aria-label={name} aria-pressed={active} aria-controls={controls} disabled={disabled}
        tabIndex={followFocus && !active ? -1 : undefined} onClick={() => onChange(option)}
        className={cn("inline-flex min-h-control-sm min-w-control-sm items-center justify-center gap-1.5 rounded-md px-1.5 py-0.5 text-control font-medium leading-tight transition-colors disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-2.5 [&_svg]:size-4 [&_svg]:shrink-0",
          fill && "min-w-0 flex-[1_1_0] sm:flex-auto", stacked && "max-md:flex-col max-md:gap-0.5 max-md:px-0.5 max-md:text-xs max-md:leading-tight",
          active ? "chosen-line font-semibold text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
        {icon}
        {short && <span aria-hidden data-label={short} className="steady-label sm:hidden">{short}</span>}
        <span data-label={text} className={cn("steady-label min-w-0", stacked && "[overflow-wrap:anywhere]", (short || iconsOnPhone) && "max-sm:sr-only")}>{text}</span>
        {/* The space keeps the label and count two words for assistive technology. */}
        {count !== undefined && " "}
        {count !== undefined && <span className={cn("text-xs tabular-nums", stacked ? "font-semibold" : "max-sm:hidden")}>{count}</span>}
      </button>;
      return hint ? <HintTrigger key={option} hint={hint} render={button} /> : button;
    })}
  </div>;
}
