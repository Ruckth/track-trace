/**
 * Compact text for agents. Lists are a header line plus one comma-separated line
 * per Ticket with the title last, so nothing needs quoting. Customer text is
 * always indented: it can never look like the tool's own output.
 */
import { TODAY_GROUP_TITLES } from "./ticket-today";
import { baht } from "./page-templates/match";
import { pageName, type PageAudience, type PageTitle } from "./ticket-pages";
import type { ChangedTicket, CreatedTicket, FoundTickets, Overview, Ticket, TicketPreview, TicketRow, TodayProject } from "./ticket-agent";

const DAY = 86_400_000;

function age(at: number, now: number) {
  const past = Math.max(0, now - at);
  if (past < 3_600_000) return `${Math.floor(past / 60_000)}m`;
  if (past < 2 * DAY) return `${Math.floor(past / 3_600_000)}h`;
  return `${Math.floor(past / DAY)}d`;
}
const stamp = (at: number) => `${new Date(at).toISOString().slice(0, 16)}Z`;
export const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
export const indented = (value: string) => value.split(/\r?\n/).map(line => `  ${line}`).join("\n");
const size = (bytes: number) => bytes < 1_048_576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

const COLUMNS = "ref,status,version,urgency,assignee,customer,tags,ready,updated,title";
/** Company names often have a comma ("Co., Ltd."), and here a comma starts the next column. */
const inColumn = (value: string) => oneLine(value.replace(/,/g, " "));
function rowLine(row: TicketRow, now: number) {
  return [row.ref, row.status, row.version, row.urgency ?? "", row.assignee ?? "", inColumn(row.customer ?? ""), row.tags?.join(";") ?? "", row.ready ?? "", age(row.updatedAt, now),
    `${row.archived ? "[archived] " : ""}${oneLine(row.title)}`].join(",");
}
export const table = (rows: TicketRow[], now = Date.now()) => [COLUMNS, ...rows.map(row => rowLine(row, now))].join("\n");

export function overviewText(result: Overview, deployment: string, now = Date.now()) {
  const mine = result.mine.length
    ? [`Open and assigned to you${result.mineHasMore ? " (latest 10; `find --assignee me --status open` lists all)" : ""}:`, table(result.mine, now)]
    : ["No open Tickets are assigned to you."];
  return [
    `${deployment}: signed in as ${result.staff.name} (${result.staff.role})`,
    "project,new,acknowledged,in_progress,waiting_for_customer,resolved,name",
    ...result.projects.map(({ key, name, totals }) =>
      [key, totals.new, totals.acknowledged, totals.in_progress, totals.waiting_for_customer, totals.resolved, oneLine(name)].join(",")),
    ...mine,
  ].join("\n");
}

export function todayText(projects: TodayProject[], now = Date.now()) {
  return projects.map(({ key, groups, team }) => [
    `${key}${groups.length ? "" : ": nothing needs you today."}`,
    ...groups.map(group => {
      const more = group.more ? "+" : "";
      const hidden = group.count - group.tickets.length;
      return [`${TODAY_GROUP_TITLES[group.id]} (${group.count}${more}):`, table(group.tickets, now), ...(hidden > 0 ? [`and ${hidden} more`] : [])].join("\n");
    }),
    ...(team ? ["person,open,oldest_open", ...team.map(row => [row.name ? inColumn(`${row.name}${row.inactive ? " (no longer active)" : ""}`) : "Nobody", `${row.open}${row.more ? "+" : ""}`,
      row.oldest === undefined ? "" : age(row.oldest, now)].join(","))] : []),
  ].join("\n")).join("\n\n") || "No active Project.";
}

export function foundText({ tickets, hasMore, after, search, customer }: FoundTickets, now = Date.now()) {
  const whose = customer === undefined ? "" : ` for ${oneLine(customer)}`;
  if (!tickets.length) return `0 Tickets${whose} match.`;
  const count = `${tickets.length} Ticket${tickets.length === 1 ? "" : "s"}${whose}`;
  const words = !search ? "" : search.matchedWords === search.words ? " with every word" : ` with ${search.matchedWords} of ${search.words} words`;
  const rest = after ? `more: --after ${after}` : hasMore ? "more match, narrow the search" : search?.weakerHidden ? "weaker matches hidden, search fewer words to see them" : "no more";
  return `${count}${words}; ${rest}\n${table(tickets, now)}`;
}

function detail(ticket: Ticket, descriptionChars: number) {
  const facts = [
    ticket.ref, ticket.status, `version ${ticket.version}`, ...(ticket.archived ? ["ARCHIVED"] : []), ...(ticket.restricted ? ["RESTRICTED"] : []),
    ...(ticket.again ? [`came back ${ticket.again}x`] : []),
    ...(ticket.urgency === undefined ? [] : [`urgency ${ticket.urgency}`]), ...(ticket.ready ? [`ready ${ticket.ready}`] : []), `assignee ${ticket.assignee ?? "none"}`,
    ...(ticket.tags ? [`tags ${ticket.tags.join(";")}`] : []), ...(ticket.kind ? [ticket.kind] : []), `from ${ticket.origin}`, `created ${stamp(ticket.createdAt)}`, `updated ${stamp(ticket.updatedAt)}`,
  ];
  const lines = [facts.join(", "), `Title: ${oneLine(ticket.title)}`];
  if (ticket.customer) lines.push(`Customer: ${oneLine(ticket.customer)}${ticket.person && ticket.person !== ticket.customer ? `, ${oneLine(ticket.person)}` : ""}${ticket.toldVia ? ` (told us by ${ticket.toldVia})` : ""}`);
  const description = ticket.description.trim();
  if (description) lines.push("Description:", indented(description.slice(0, descriptionChars)));
  if (description.length > descriptionChars) lines.push(`(${description.length - descriptionChars} more characters: get ${ticket.ref})`);
  const fix = ({ problem, changed, todo }: NonNullable<Ticket["closing"]>) =>
    [`  Problem: ${oneLine(problem)}`, `  Changed: ${oneLine(changed)}`, ...(todo ? [`  To do: ${oneLine(todo)}`] : [])];
  if (ticket.closing) lines.push("Resolved with (the customer reads this):", ...fix(ticket.closing));
  if (ticket.fixedIn) lines.push(`Fixed in version ${ticket.fixedIn}`);
  if (ticket.lastTime) lines.push("Resolved with last time:", ...fix(ticket.lastTime));
  const { request } = ticket;
  if (request) {
    const { price } = request;
    lines.push(price ? `Request price: ${price.baht ? `${price.baht} THB` : "free"}, ${price.days} working days. They get: ${oneLine(price.gets)}` : "Request: no price yet (update --price '<baht> <days> <what they get>').",
      ...(request.goingOnWithout ? [`  Going on without the OK and the yes: ${oneLine(request.goingOnWithout)}`]
        : price ? [`  Owner's OK: ${request.owner === "ok" ? "yes" : request.owner === "change" ? `change asked: ${oneLine(request.changeAsked!)}` : "waiting"}`,
          `  Customer: ${request.customer}${request.customerReason ? `: ${oneLine(request.customerReason)}` : ""}`] : []),
      ...(request.beforeStart ? [`  Before work starts: ${request.beforeStart.join(", ")}`] : []));
  }
  const { agreement } = ticket;
  if (agreement) lines.push(`Agreed in LINE, confirmed ${stamp(agreement.at)}${agreement.by ? ` by ${oneLine(agreement.by)}${agreement.byTeam ? " · Team" : ""}` : ""}:`,
    ...agreement.points.map(point => `  - ${oneLine(point.text)}${point.wish ? " (customer's wish)" : ""}`));
  if (ticket.groupLanguage) lines.push(`Their LINE group reads ${ticket.groupLanguage === "th" ? "Thai (th)" : "English (en)"}: write what goes to the customer in that language.`);
  if (ticket.files.length) lines.push(`Files (${ticket.files.length}):`, ...ticket.files.map(file => `  ${oneLine(file.name)}, ${file.type}, ${size(file.size)}, ${file.url}`));
  if (ticket.teamNotes) lines.push("Team notes (team note, never quote to the customer):", ...ticket.teamNotes.map(note =>
    `  ${note.by}${note.key ? ` · key ${note.key}` : ""} ${new Date(note.at).toISOString()}: ${note.body.replace(/\s*\n\s*/g, " / ")}`));
  if (ticket.notes.length) lines.push(`Notes on files (${ticket.notes.length}):`, ...ticket.notes.map(note =>
    `  ${oneLine(note.file)} ${"time" in note && note.time !== undefined ? `at ${note.time}s` : "x" in note ? `at ${note.x},${note.y}` : ""}: ${oneLine(`${note.label} ${note.text}`)}`));
  if (ticket.messages.length) {
    lines.push(`Messages (latest ${ticket.messages.length}${ticket.moreMessages ? "; --messages 30 for more" : ""}, oldest first):`);
    for (const message of ticket.messages) {
      // Who wrote it in the LINE group; a colleague marked as Team is the team there too.
      const line = message.lineName === undefined ? "" : ["LINE", oneLine(message.lineName), message.lineTeam ? "Team" : ""].filter(Boolean).join(" · ");
      const extra = [line, message.by ? oneLine(message.by) : "", message.asked ? "asked for a reply" : "", message.files ? `${message.files} files` : "", message.link ?? ""].filter(Boolean).join(", ");
      lines.push(`  [${stamp(message.at)} ${message.role}${extra ? `, ${extra}` : ""}]`, ...(message.body ? [indented(indented(message.body))] : []));
    }
  } else if (!ticket.canReply && !ticket.archived) lines.push("No customer is linked, so this Ticket takes no replies.");
  if (ticket.pages.length) lines.push(`Pages (${ticket.pages.length}):`, ...ticket.pages.map(page => `  ${pageLine(page)}`));
  if (ticket.history.length) lines.push("History (newest first):", ...ticket.history.map(event =>
    `  ${stamp(event.at)} ${event.by}${event.key ? ` through key "${oneLine(event.key)}"` : ""} ${event.action}${event.from ? ` ${event.from} -> ${event.to}` : ""}${event.ready ? ` ready ${event.ready}` : ""}${event.why ? ` "${oneLine(event.why)}"` : ""}`));
  return lines.join("\n");
}
export const ticketsText = (tickets: Ticket[], descriptionChars = Infinity) => tickets.map(ticket => detail(ticket, descriptionChars)).join("\n\n");

export function changedText(rows: ChangedTicket[], now = Date.now()) {
  const same = rows.filter(row => !row.changed).map(row => row.ref);
  const moved = rows.filter(row => row.previousStatus !== row.status).map(row => `${row.ref} ${row.previousStatus} -> ${row.status}`);
  return [
    `${rows.length - same.length} changed${same.length ? `, already so: ${same.join(", ")}` : ""}${moved.length ? ` (${moved.join("; ")})` : ""}`,
    table(rows, now),
  ].join("\n");
}

type Failure = { code: string; message: string; hint?: string; requestId?: string; cleanupUnknown?: boolean };
export function errorText({ code, message, hint, requestId, cleanupUnknown }: Failure) {
  return [`error ${code}: ${message}`, hint, requestId && `Retry with --request-id ${requestId}; a new id could create a duplicate.`,
    cleanupUnknown && "Uploaded files could not be confirmed as removed."].filter(Boolean).join("\n");
}

type ShownPage = { pageId: string; url?: string; appUrl?: string; customerUrl?: string; audience?: PageAudience | "link"; title?: PageTitle };
const OPENS: Record<PageAudience | "link", string> = { staff: "staff only", customer: "staff and the customer", link: "anyone with the link" };
const pageAddress = (page: ShownPage) => page.url ?? page.customerUrl ?? page.appUrl ?? "(open it on the Ticket)";
const pageLine = (page: ShownPage, ...more: string[]) =>
  `${pageAddress(page)} (${[page.title && oneLine(pageName(page.title)), page.audience && OPENS[page.audience], `page ${page.pageId}`, ...more].filter(Boolean).join(", ")})`;

/** What a retake found, one line for each step. */
const changedLines = (changed: string[] | undefined) => !changed ? [] : changed.length ? changed.map(place => `changed ${place}`) : ["same   no screen of this page has changed"];

/** Text for the existing create, image, page and session commands. */
type NameGroup = { area: string; names: { name: string; count: number; shows?: string; icon?: boolean }[] };
/** A long list says the same thing many times; a few of its rows are enough to see how it is named. */
function nameLines(groups: NameGroup[]) {
  const alike = new Map<string, number>();
  return groups.flatMap(({ area, names }) => {
    const inside = names.map(({ name }) => name).join("\n"), seen = (alike.get(inside) ?? 0) + 1;
    if (area) alike.set(inside, seen);
    if (seen > 3) return seen === 4 ? ["  … more parts with the same names"] : [];
    const like = new Map<string, number>();
    const rows = names.flatMap(({ name, count, shows, icon }) => {
      const start = name.slice(0, name.indexOf(":") + 9), nth = (like.get(start) ?? 0) + 1;
      like.set(start, nth);
      return nth > 4 ? nth === 5 ? ["… more like these"] : [] : [`${name}${count > 1 ? `   (${count} times)` : ""}${shows ? `   shows "${shows}"` : ""}${icon ? "   (icon only)" : ""}`];
    });
    return [...(area ? [`  in ${area}`] : []), ...rows.map(row => `${area ? "    " : "  "}${row}`)];
  });
}

export const commandText = {
  created: (value: CreatedTicket) =>
    value.created ? `created ${value.ticket}, ${value.status}, version ${value.version}` : `${value.ticket} already existed for request ${value.requestId}; nothing was created`,
  preview: ({ ticket }: TicketPreview) =>
    [`valid, not created: project ${ticket.project ?? "(only one)"}, ${ticket.media.length} images`, `Title: ${oneLine(ticket.title)}`, ...(ticket.customer ? [`Customer: ${oneLine(ticket.customer)}`] : []), ...(ticket.description ? ["Description:", indented(ticket.description)] : [])].join("\n"),
  attached: ({ ticket }: { ticket: { ticket: string; version: number; mediaCount: number } }) => `${ticket.ticket} now has ${ticket.mediaCount} files, version ${ticket.version}`,
  pageStarted: (page: { file: string; files: string[]; help: string }) =>
    `created ${page.file}${page.files.includes("design.html") ? " and design.html" : page.files.length > 1 ? ` and ${page.files.length - 1} sample pictures` : ""}\nhelp   ${page.help}\nnext   change the file, then ./ticket page check ${page.file}`,
  pageChecked: (page: { template: string; page: string; sheet?: string[]; steps: number; moves: number; found?: number; left?: number; match?: { same: number; of: number; apart: number }; pictures: number; took: number; kept?: true; changed?: string[]; sameSheet?: boolean; codeBytes: number; warnings: string[]; played: boolean }) =>
    [`ok     ${page.template}, ${[page.steps && `${page.steps} steps`, page.moves && `${page.moves} moves`, page.found && `${page.found} problems with ${page.left} left`, `${page.pictures} ${page.found ? "different pictures" : "pictures"}`].filter(Boolean).join(", ")}, ${Math.ceil(page.codeBytes / 1024)} KB without pictures${page.took ? `, ${page.took} ${page.moves ? "moves" : "places"} taken now` : page.kept ? ", nothing taken again" : ""}`, ...changedLines(page.changed),
      ...(page.match ? [`match  ${page.match.same} of ${page.match.of}${page.match.same === page.match.of ? "" : `, ${baht(page.match.apart)} apart`}`] : []),
      ...(page.sheet ?? []).map((sheet, index) => `sheet  ${sheet}${page.sameSheet ? "   the same as before" : "   look at this once"}`), `page   ${page.page}`,
      ...(page.played ? [] : ["warn   nothing was played: `pnpm exec playwright install chromium`"]), ...page.warnings.map(warning => `warn   ${warning}`)].join("\n"),
  pageNames: (screen: { address: string; as?: string; device: string; lang: string; scenes: string[]; groups: NameGroup[] }) =>
    [[screen.address, screen.as, screen.device, screen.lang].filter(Boolean).join("  "),
      ...nameLines(screen.groups),
      ...(screen.scenes.length ? [`prepared screens: ${screen.scenes.map(name => `scene:${name}`).join(", ")}`] : [])].join("\n"),
  pageGrabbed: (grab: { file: string; screen: string; on: string; bytes: number; limit: number; pictures: string[]; names: string[]; different?: number; look: string; warnings: string[] }) =>
    [`added  screen "${grab.screen}" (${grab.on}) to ${grab.file}, ${Math.ceil(grab.bytes / 1024)} of ${grab.limit / 1024} KB${grab.pictures.length ? `, ${grab.pictures.length} pictures` : ""}`,
      `look   ${grab.look}   left the app, right the design${grab.different === undefined ? "" : `: ${grab.different}% is different`}`,
      ...(grab.names.length ? [`data-a ${grab.names.join(" | ")}`] : []), ...grab.warnings.map(warning => `warn   ${warning}`)].join("\n"),
  published: (page: ShownPage & { ticket: string; created: boolean; fileCount: number; replaced?: boolean; changed?: string[]; questions?: number; warnings?: string[] }) =>
    [pageAddress(page), ...changedLines(page.changed), `${page.created ? page.replaced ? "new version, same link," : "published" : "already published"} on ${page.ticket}${page.audience ? ` for ${OPENS[page.audience]}` : ""}, ${page.fileCount} files, page ${page.pageId}`,
      ...(page.questions && page.audience === "staff" ? [`${page.questions === 1 ? "1 question waits" : `${page.questions} questions wait`} with it. page share sends page and questions together; ./ticket answers ${page.ticket} prints what they choose`] : []),
      ...(page.warnings ?? []).map(warning => `warn   ${warning}`)].join("\n"),
  pageWritten: (page: { file: string; files: string[]; pictures: number; help: string; missing?: string[] }) =>
    [`wrote  ${page.file}, ${page.pictures} pictures${page.files.some(file => file.endsWith(".html")) ? " and its design" : ""}`, `help   ${page.help}`,
      ...(page.missing ?? []).map(name => `warn   the page never had the photo ${name}; put it there before its screen is taken again`),
      `next   change the file, then ./ticket page check ${page.file}`].join("\n"),
  pages: (value: { ticket: string; pages: Array<ShownPage & { publishedAt: number }> }) =>
    value.pages.length ? value.pages.map(page => pageLine(page, stamp(page.publishedAt))).join("\n") : `${value.ticket} has no published pages.`,
  sharedPage: (page: ShownPage & { ticket: string; changed: boolean; told: boolean; ask?: string }) =>
    [pageAddress(page), `${page.changed ? "now opens" : "already opens"} for ${OPENS[page.audience ?? "link"]} on ${page.ticket}${page.told ? `. The customer got a message${page.ask ? " with the questions" : ""}` : ""}`].join("\n"),
  revoked: (value: { ticket: string; pageId: string }) => `page ${value.pageId} on ${value.ticket} no longer opens`,
};
