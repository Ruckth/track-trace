import { Chip } from "@/components/ui/chip";
import type { TicketTag } from "@/lib/types";

/** Tag chips. A tag's color is its tone; the name is always written out. */
export function TicketTagList({ tags }: { tags: TicketTag[] }) {
  if (!tags.length) return null;
  return <span className="inline-flex min-w-0 max-w-full flex-wrap gap-1">{tags.map(tag =>
    <Chip key={tag._id} tone={tag.color} className="break-words [overflow-wrap:anywhere]">{tag.name}</Chip>)}</span>;
}
