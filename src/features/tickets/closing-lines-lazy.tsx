import { lazyWithPreload } from "@/lib/lazy-with-preload";

/** Only a resolved issue has lines, so the first screen does not carry their code. */
export const ClosingLines = lazyWithPreload(() => import("./closing-lines").then(module => module.ClosingLines));
