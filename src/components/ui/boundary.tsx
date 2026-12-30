import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Keeps a part that fails from taking the screen with it. Without `fallback` it shows nothing. `retry` draws it anew. */
export class Boundary extends Component<{ children: ReactNode; fallback?: (retry: () => void) => ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  retry = () => this.setState({ failed: false });
  render() { return this.state.failed ? this.props.fallback?.(this.retry) ?? null : this.props.children; }
}

/** What did not load or open, said where it would be, with a way to try again. */
export function Failed({ words, again, retry }: { words: string; again: string; retry: () => void }) {
  return <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
    <p>{words}</p>
    <Button type="button" size="sm" variant="outline" onClick={retry}>{again}</Button>
  </div>;
}
