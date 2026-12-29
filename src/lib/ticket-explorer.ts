import type { FilterNode, FilterQuery, FilterRule } from "@/components/reui/filters/filters-types";
import { matchesCondition, type TicketCondition } from "../../shared/ticket-queue";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { BOARD_COLUMNS } from "./kanban-board";
import type { TicketTag } from "./types";

export type ExplorerTicket = import("../../shared/ticket-contracts").TicketSummary & { description?: string };
export type ExplorerTag = TicketTag;
export type SortField = "ticketNumber" | "title" | "tags" | "status" | "createdAt" | "updatedAt" | "urgencyScore";
export type ExplorerSort = { field: SortField; direction: "asc" | "desc" };

/** Calendar arithmetic, rather than 24 hours, keeps inclusive dates correct across DST. */
export function dateBoundary(value: unknown, after = false): number | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  if (after) date.setDate(date.getDate() + 1);
  return date.getTime();
}

/** One rule as the server reads it, or nothing while it is not finished. */
function ruleCondition(rule: FilterRule): TicketCondition | undefined {
  const field = rule.path[0];
  if (field === "urgencyScore" && rule.operator === "unset") return { urgency: null };
  if (!Array.isArray(rule.value)) return;
  const values = rule.value;
  if ((field === "tags" || field === "status") && rule.operator === "in") {
    const selected = values.filter(value => typeof value === "string" && value.length > 0) as string[];
    if (selected.length === 0) return;
    return field === "status" ? { status: selected } : { tags: selected };
  }
  if (rule.operator !== "between" || values.length !== 2) return;
  if (field === "urgencyScore") {
    const [from, to] = values as number[];
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > 100 || from > to) return;
    return { urgency: [from, to] };
  }
  if (field === "createdAt" || field === "updatedAt") {
    const start = dateBoundary(values[0]);
    const end = dateBoundary(values[1], true);
    if (start === null || end === null || end <= start) return;
    return field === "createdAt" ? { createdAt: [start, end] } : { updatedAt: [start, end] };
  }
}

/** Compile only committed conditions. A draft inside an OR group must not admit every Ticket. */
function compileFilters(node: FilterNode): { count: number; condition?: TicketCondition } {
  if (node.type === "rule") {
    const condition = ruleCondition(node);
    return condition ? { count: 1, condition: node.negated ? { not: condition } : condition } : { count: 0 };
  }
  const children = node.rules.map(compileFilters).filter(child => child.count > 0);
  const count = children.reduce((total, child) => total + child.count, 0);
  const conditions = children.map(child => child.condition!);
  return count ? { count, condition: node.combinator === "and" ? { all: conditions } : { any: conditions } } : { count };
}

/** The committed filters as the server applies them; undefined when there are none. */
export const filterCondition = (node: FilterNode) => compileFilters(node).condition;

export function countCommittedRules(node: FilterNode): number {
  return compileFilters(node).count;
}

export function filterTickets<T extends ExplorerTicket>(items: T[], search: string, query: FilterQuery): T[] {
  const text = search.trim().toLocaleLowerCase();
  const { condition } = compileFilters(query);
  if (!text && !condition) return items;
  return items.filter(item => (!text || `${formatTicketNumber(item.ticketNumber, item.projectKey)} ${item.title} ${item.description ?? item.excerpt ?? ""}`.toLocaleLowerCase().includes(text))
    && (!condition || matchesCondition(item, condition)));
}

export function sortTickets<T extends ExplorerTicket>(items: T[], sort: ExplorerSort, tags: ExplorerTag[], language: string): T[] {
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  // A tag name list is a sort key. Build it once per Ticket, outside the comparator.
  let tagsByTicket: Map<string, string> | undefined;
  if (sort.field === "tags") {
    const tagNames = new Map(tags.map(tag => [tag._id, tag.name]));
    tagsByTicket = new Map(items.map(item => [
      item._id,
      (item.tagIds ?? []).map(id => tagNames.get(id) ?? "").sort(collator.compare).join(", "),
    ]));
  }
  const value = (item: T) => sort.field === "tags" ? tagsByTicket?.get(item._id) ?? "" : sort.field === "status" ? BOARD_COLUMNS.indexOf(item.status) : item[sort.field] ?? 0;
  return [...items].sort((a, b) => {
    if (sort.field === "urgencyScore" && (a.urgencyScore === undefined || b.urgencyScore === undefined)) {
      if (a.urgencyScore !== b.urgencyScore) return a.urgencyScore === undefined ? 1 : -1;
    }
    const av = value(a); const bv = value(b);
    const order = typeof av === "number" && typeof bv === "number" ? av - bv : collator.compare(String(av), String(bv));
    return (sort.direction === "asc" ? order : -order) || String(a._id).localeCompare(String(b._id));
  });
}

export function paginateTickets<T>(items: T[], page: number, pageSize: number) {
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  return { page: current, pages, rows: items.slice((current - 1) * pageSize, current * pageSize) };
}
