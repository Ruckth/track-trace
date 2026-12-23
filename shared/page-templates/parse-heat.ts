/** The table of a Check: which screens, which kinds of problem, and every problem with its pictures. */
import { suggestion } from "../ticket-steps";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { shortName, type PlanReader } from "./parse-plan";
import { HEAT_LEVELS, HEAT_STATUSES, type HeatItem, type HeatPart, type Look } from "./types";

/** What this part needs from the reader of the whole file. */
export interface HeatReader extends PlanReader {
  /** Who looks at the app, on what, and in which language. */
  screenFields(at: string, value: unknown): void;
  /** A screen with a place on it, or nothing when it has a mistake or no picture yet. */
  look(at: string, value: unknown, ownScreen: boolean): Look | undefined;
}

export const HEAT_FIELDS = ["note", "places", "kinds", "items"] as const;

export function readHeat(check: HeatReader, at: string, input: Record<string, unknown>): Omit<HeatPart, "type" | "heading"> {
  const placeIds = new Set<string>(), kindIds = new Set<string>(), withScreen = new Set<string>();
  const places = check.list(`${at}.places`, input.places, { max: LIMIT.heatPlaces }, (value, place) => {
    const item = check.fields(place, value, ["id", "name", "who", "screen"]), id = shortName(check, `${place}.id`, item.id, placeIds);
    if (item.screen !== undefined) { check.screenFields(`${place}.screen`, item.screen); withScreen.add(id); }
    return { id, name: check.words(`${place}.name`, item.name, LIMIT.heatName), ...check.optional(place, item, { who: LIMIT.heatName }) };
  });
  const kinds = check.list(`${at}.kinds`, input.kinds, { max: LIMIT.heatKinds }, (value, place) => {
    const item = check.fields(place, value, ["id", "name"]);
    return { id: shortName(check, `${place}.id`, item.id, kindIds), name: check.words(`${place}.name`, item.name, LIMIT.heatKind) };
  });
  const known = (place: string, value: unknown, ids: ReadonlySet<string>, what: string) => {
    if (typeof value !== "string" || !ids.has(value)) check.fail(place, value === undefined ? `is missing. Write the "id" of one of the ${what}` : `${JSON.stringify(value)} is not one of the ${what}.${suggestion(String(value), [...ids])}`);
    return String(value);
  };
  const items = check.list(`${at}.items`, input.items, { max: LIMIT.heatItems }, (value, place): HeatItem => {
    const item = check.fields(place, value, ["place", "kind", "level", "label", "problem", "fix", "status", "before", "after"]);
    const status = check.choice(`${place}.status`, item.status, HEAT_STATUSES, "status") ?? "planned", where = known(`${place}.place`, item.place, placeIds, "places");
    const before = check.look(`${place}.before`, item.before, withScreen.has(where));
    if (item.after === undefined && status !== "planned") check.fail(`${place}.after`, `is missing. Show the screen after the fix, or write "status": "planned"`);
    const after = item.after === undefined ? undefined : check.look(`${place}.after`, item.after, withScreen.has(where));
    if (status === "fixed" && before && after && before.picture === after.picture && before.spot.join() === after.spot.join()) check.warn(place, 'is "fixed", but both pictures are the same');
    return {
      place: where, kind: known(`${place}.kind`, item.kind, kindIds, "kinds"), level: check.choice(`${place}.level`, item.level, HEAT_LEVELS, "level") ?? "small", status,
      label: check.words(`${place}.label`, item.label, LIMIT.heatLabel), problem: check.words(`${place}.problem`, item.problem, LIMIT.heatText), fix: check.words(`${place}.fix`, item.fix, LIMIT.heatText),
      // Without a picture the file has a mistake, or the command still takes it. Such a page is never drawn.
      before: before ?? { picture: "", spot: [0, 0, 100, 100], act: "look" }, ...(after ? { after } : {}),
    };
  });
  return { ...check.optional(at, input, { note: LIMIT.line }), places, kinds, items };
}
