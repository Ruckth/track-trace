import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

// The project's own size tokens (tailwind.config.ts), so later classes still replace them.
const twMerge = extendTailwindMerge({
  extend: {
    theme: { spacing: ["control", "control-sm", "button", "button-sm"], borderRadius: ["button"] },
    classGroups: { "font-size": [{ text: ["control", "entry"] }] },
  },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
