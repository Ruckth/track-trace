import { lazy, Suspense, type ComponentProps } from "react";

const Lines = lazy(() => import("./closing-lines").then(module => ({ default: module.ClosingLines })));

/** Only a resolved issue has lines, so the first screen does not carry their code. */
export const ClosingLines = (props: ComponentProps<typeof Lines>) => <Suspense fallback={null}><Lines {...props} /></Suspense>;
