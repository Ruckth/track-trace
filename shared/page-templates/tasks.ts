/** What is left. The page, the command and the server count here, so nobody writes a status that is wrong tomorrow. */
import type { GateItem, TaskItem, TasksPart } from "./types";

export const GATE_ANSWERS = ["decides", "stop", "back"] as const;
export const isGate = (item: TaskItem | GateItem): item is GateItem => "gate" in item;
/** An idea is not an answer. */
export const isAnswered = (gate: GateItem, answer: (typeof GATE_ANSWERS)[number]) => !!gate[answer] && !gate[answer].idea;

export type TaskState = {
  task: TaskItem; state: "done" | "now" | "waiting";
  /** So many tasks have to be finished first. */
  waitsFor: number;
  /** A gate before it is not open. */
  behind: boolean;
};
export type GateState = { gate: GateItem; missing: number; state: "open" | "ready" | "closed" };
export type TaskRow = TaskState | GateState;
/** One line that says how it stands: up to the next gate, or for all tasks when no gate is left. */
export type TaskHead = { state: "ready" } | { state: "notReady"; tasks: number; answers: number } | { state: "left"; tasks: number; of: number } | { state: "allDone" };

export function countTasks({ items }: Pick<TasksPart, "items">): { rows: TaskRow[]; head: TaskHead } {
  const tasks = items.filter((item): item is TaskItem => !isGate(item)), done = new Set(tasks.filter(task => task.done).map(task => task.id));
  let left = 0, head: TaskHead | undefined;
  const rows = items.map((item): TaskRow => {
    if (!isGate(item)) {
      const waitsFor = item.after.filter(id => !done.has(id)).length, behind = !!head;
      if (!item.done) left++;
      return { task: item, state: item.done ? "done" : waitsFor || behind ? "waiting" : "now", waitsFor, behind };
    }
    const missing = GATE_ANSWERS.filter(answer => !isAnswered(item, answer)).length;
    if (item.open) return { gate: item, missing, state: "open" };
    const ready = !head && !left && !missing;
    head ??= ready ? { state: "ready" } : { state: "notReady", tasks: left, answers: missing };
    return { gate: item, missing, state: ready ? "ready" : "closed" };
  });
  return { rows, head: head ?? (left ? { state: "left", tasks: left, of: tasks.length } : { state: "allDone" }) };
}

/** The first way that comes back to where it started, or nothing. */
export function findCircle(tasks: readonly Pick<TaskItem, "id" | "after">[]): string[] | undefined {
  const after = new Map(tasks.map(task => [task.id, task.after])), clear = new Set<string>();
  const walk = (id: string, way: string[]): string[] | undefined => {
    if (way.includes(id)) return [...way.slice(way.indexOf(id)), id];
    if (clear.has(id)) return undefined;
    for (const next of after.get(id) ?? []) { const found = walk(next, [...way, id]); if (found) return found; }
    clear.add(id);
    return undefined;
  };
  for (const { id } of tasks) { const found = walk(id, []); if (found) return found; }
  return undefined;
}
