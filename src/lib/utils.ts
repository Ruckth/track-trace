import { clsx, type ClassValue } from "clsx";
import { useEffect, useState } from "react";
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

/**
 * The value once it has stayed the same for `delay` milliseconds, so words typed quickly ask the server once.
 * Lives here because a file of its own would be one more download before the customer's list.
 */
export function useSettled<T>(value: T, delay: number, initial = value) {
  const [settled, setSettled] = useState(initial);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
