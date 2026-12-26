/**
 * `ticket study`: puts Tickets into files for sub agents, then checks and joins
 * what they wrote. The agent that runs it starts the sub agents itself, with any
 * model it has; nothing here calls one or needs a key for one.
 */
import { randomInt } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentTickets, Ticket } from "../../shared/ticket-agent";
import { byUrgency, joinFileText, readFileAnswer, readJoinAnswer, STUDY_LIMITS, studied, studyFiles, studyFileText, studyPeriod, studyText,
  type FileAnswer, type SameProblem, type StudyFile, type StudyInput, type StudyResult, type TicketToStudy } from "../../shared/ticket-study";
import { EXIT, inputError, TicketCliError, usageError } from "./errors";
import { openStudyFolder, requireNoOpenStudy, studies, STUDY_FACTS, STUDY_ID } from "./study-folder";
import type { StudyPictures } from "./study-pictures";

type Facts = { startedAt: number; question?: string; files: StudyFile[]; restricted: string[]; more: boolean };
type Place = { folder: string; now: number; pictures?: StudyPictures };
export type StartedStudy = { id: string; tickets: number; files: string[]; restricted: string[]; more: boolean; /** Only when pictures were asked for. */ pictures?: { shown: number; left: number } };
/** `waiting`: these files have no usable answer. `join`: one more sub agent reads this file. */
export type StudyState =
  | { state: "waiting"; files: { path: string; reason: string }[] }
  | { state: "join"; file: string; reason?: string }
  | ({ state: "done" } & StudyResult);

const READ_AT_ONCE = 10;
const PARALLEL = 4;
const PAGE = 50;
const PICTURES_AT_ONCE = 8;

const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

function bounded(name: string, value: number | undefined, fallback: number, max: number) {
  const number = value ?? fallback;
  if (!Number.isInteger(number) || number < 1 || number > max) throw inputError("INVALID_LIMIT", `${name} is a whole number from 1 to ${max}.`);
  return number;
}

/** The newest matching Tickets, up to the limit, and whether more exist. */
async function chosen(tickets: AgentTickets, { tickets: named, since, limit: wanted, status, project, assignee }: StudyInput, now: number) {
  const limit = bounded("limit", wanted, STUDY_LIMITS.defaultTickets, STUDY_LIMITS.tickets);
  if (named?.length) {
    if (status?.length || project?.length || assignee !== undefined || since !== undefined) throw inputError("INVALID_INPUT", "Name Tickets or give filters, not both.");
    const refs = [...new Set(named)];
    if (refs.length > STUDY_LIMITS.tickets) throw inputError("STUDY_TOO_MANY", `Study at most ${STUDY_LIMITS.tickets} Tickets at a time.`);
    return { refs, more: false };
  }
  const from = since === undefined ? 0 : now - studyPeriod(since);
  // With a period, Tickets that are already resolved belong to the answer too.
  const filter = { project, assignee, status: status?.length ? status : since === undefined ? ["open" as const] : undefined };
  const refs: string[] = [];
  let after: string | undefined;
  do {
    const page = await tickets.find({ ...filter, limit: PAGE, after });
    const recent = page.tickets.filter(ticket => ticket.createdAt >= from);
    refs.push(...recent.map(ticket => ticket.ref));
    // Newest first, but imported Tickets can be out of order, so only a page without any ends the search.
    after = recent.length || !from ? page.after : undefined;
  } while (after && refs.length <= limit);
  return { refs: refs.slice(0, limit), more: refs.length > limit };
}

async function readAll(tickets: AgentTickets, refs: string[]) {
  const read: Ticket[] = [];
  for (const group of chunks(chunks(refs, READ_AT_ONCE), PARALLEL)) {
    read.push(...(await Promise.all(group.map(part => tickets.get(part, { messages: STUDY_LIMITS.messages })))).flat());
  }
  // An older deployment leaves the field out, which must not read as "not restricted".
  if (read.some(ticket => typeof ticket.restricted !== "boolean")) {
    throw new TicketCliError("DEPLOYMENT_OUTDATED", "This deployment cannot say yet which Tickets are restricted.", EXIT.remote, "Deploy the current Convex functions first.");
  }
  return read;
}

const LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const newId = () => Array.from({ length: 6 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
const save = (path: string, text: string) => writeFileSync(path, text, { mode: 0o600 });

/** Small copies of the first pictures of each Ticket, in the study's own folder so they go when it goes. */
async function withPictures(tickets: Ticket[], place: string, pictures: StudyPictures): Promise<TicketToStudy[]> {
  const result = tickets.map(ticket => ({ ...ticket, pictures: [] as string[], picturesLeft: 0 }));
  const wanted = result.flatMap(ticket => {
    const images = ticket.files.filter(file => file.type.startsWith("image/"));
    ticket.picturesLeft = images.length;
    return images.slice(0, STUDY_LIMITS.pictures).map((image, index) => ({ ticket, url: image.url, path: join(place, `${ticket.ref}-${index + 1}.jpg`) }));
  }).slice(0, STUDY_LIMITS.allPictures);
  for (const group of chunks(wanted, PICTURES_AT_ONCE)) {
    await Promise.all(group.map(async ({ ticket, url, path }) => {
      // A picture that cannot be opened is counted, and the Ticket is still read.
      const bytes = await pictures.small(url).catch(() => undefined);
      if (bytes) { writeFileSync(path, bytes, { mode: 0o600 }); ticket.pictures.push(path); ticket.picturesLeft--; }
    }));
  }
  for (const ticket of result) ticket.pictures.sort();
  return result;
}

export async function startStudy(tickets: AgentTickets, question: string | undefined, input: StudyInput, { folder, now, pictures }: Place): Promise<StartedStudy> {
  const asked = question?.trim() || undefined;
  if (asked && asked.length > STUDY_LIMITS.questionChars) throw inputError("INVALID_QUESTION", `The question has at most ${STUDY_LIMITS.questionChars} characters.`);
  const perFile = bounded("per-file", input.perFile, STUDY_LIMITS.perFile, STUDY_LIMITS.perFile);
  requireNoOpenStudy(folder, now);
  const { refs, more } = await chosen(tickets, input, now);
  const read = refs.length ? await readAll(tickets, refs) : [];
  const allowed = read.filter(ticket => !ticket.restricted), restricted = read.filter(ticket => ticket.restricted).map(ticket => ticket.ref);
  if (!allowed.length) throw inputError("STUDY_EMPTY", restricted.length ? `Every matching Ticket is restricted: ${restricted.join(", ")}.` : "No Ticket matches.");

  openStudyFolder(folder);
  const id = newId(), place = join(folder, id);
  mkdirSync(place, { mode: 0o700 });
  const shown: TicketToStudy[] = input.pictures && pictures ? await withPictures(allowed, place, pictures) : allowed;
  const parts = studyFiles(shown, perFile);
  const files = parts.map((part, index) => {
    const path = join(place, `${index + 1}.txt`);
    save(path, studyFileText(part, join(place, `${index + 1}.json`), asked));
    return path;
  });
  // Last, because a study exists once its facts do.
  const facts: Facts = { startedAt: now, files: parts.map(part => ({ tickets: part.map(studied) })), restricted, more, ...(asked ? { question: asked } : {}) };
  save(join(place, STUDY_FACTS), JSON.stringify(facts));
  const sum = (of: (ticket: TicketToStudy) => number | undefined) => shown.reduce((total, ticket) => total + (of(ticket) ?? 0), 0);
  return { id, tickets: allowed.length, files, restricted, more, ...(input.pictures ? { pictures: { shown: sum(ticket => ticket.pictures?.length), left: sum(ticket => ticket.picturesLeft) } } : {}) };
}

/** The study with this id, or the only one there is. */
function studyId(given: string | undefined, { folder, now }: Place) {
  const known = studies(folder, now).map(study => study.id);
  const id = given ?? (known.length === 1 ? known[0] : undefined);
  if (id && STUDY_ID.test(id) && known.includes(id)) return id;
  throw inputError("STUDY_NOT_FOUND", `${given ? `There is no study ${given} in this checkout` : "Name the study"}.${known.length ? ` Open: ${known.join(", ")}.` : " A study is removed once it was shown, or after a day."}`);
}

const written = (path: string) => { try { return readFileSync(path, "utf8"); } catch { return undefined; } };

/**
 * What the sub agents found, once they are done. A complete answer removes the
 * files with customer text and lets this checkout change Tickets again.
 */
export function readStudy(given: string | undefined, { partial = false, join: joined = true }: { partial?: boolean; join?: boolean }, at: Place): StudyState {
  const id = studyId(given, at), place = join(at.folder, id);
  const facts = JSON.parse(readFileSync(join(place, STUDY_FACTS), "utf8")) as Facts;
  const answers: FileAnswer[] = [], waiting: { path: string; reason: string }[] = [], notRead: string[] = [];
  facts.files.forEach((file, index) => {
    const text = written(join(place, `${index + 1}.json`));
    const answer = text === undefined ? undefined : readFileAnswer(text, file, facts.question !== undefined);
    if (answer) { answers.push(answer); notRead.push(...answer.unanswered); return; }
    waiting.push({ path: join(place, `${index + 1}.txt`), reason: text === undefined ? "no answer yet" : "the answer is not the JSON that was asked for" });
    notRead.push(...file.tickets.map(ticket => ticket.ref));
  });
  if (waiting.length && (!partial || !answers.length)) return { state: "waiting", files: waiting };

  let same: SameProblem[] = answers.flatMap(answer => answer.same);
  if (answers.length > 1 && joined) {
    const file = join(place, "join.txt"), text = written(join(place, "join.json"));
    const found = text === undefined ? undefined : readJoinAnswer(text, answers);
    if (!found) {
      save(file, joinFileText(answers, join(place, "join.json")));
      return { state: "join", file, ...(text === undefined ? {} : { reason: "the answer is not the JSON that was asked for" }) };
    }
    same = found;
  }
  rmSync(place, { recursive: true, force: true });
  return { state: "done", tickets: answers.flatMap(answer => answer.answers).sort(byUrgency), same, notRead, restricted: facts.restricted, more: facts.more, ...(facts.question ? { question: facts.question } : {}) };
}

export function cancelStudy(given: string | undefined, at: Place) {
  const id = studyId(given, at);
  rmSync(join(at.folder, id), { recursive: true, force: true });
  return id;
}

/** Below this, starting a sub agent costs more than the reading it saves. */
const WORTH_IT = 15;
const send = (path: string) => `  Read ${path} and do what its first part says.`;

export function startedText({ id, tickets, files, restricted, more, pictures }: StartedStudy) {
  return [
    `Study ${id}: ${tickets} Ticket${tickets === 1 ? "" : "s"} in ${files.length} file${files.length === 1 ? "" : "s"}.${more ? " More match; narrow it or raise --limit." : ""}${restricted.length ? ` Left out, restricted: ${restricted.join(" ")}.` : ""}`,
    ...(pictures ? [`Pictures: ${pictures.shown}${pictures.left ? `; ${pictures.left} more are left out` : ""}.`] : []),
    ...(tickets < WORTH_IT ? ["Few Tickets: `./ticket get` is cheaper. Cancel with `./ticket study cancel`, unless you want them out of your own context."] : []),
    `Do not open ${files.length === 1 ? "the file" : "the files"} yourself. Start one sub agent with a cheap model${pictures?.shown ? " that can see pictures" : ""} for each line, all at once, with exactly this text:`,
    ...files.map(send),
    `When they are done: ./ticket study show ${id}`,
    "Until then this checkout cannot change Tickets, for at most 15 minutes.",
  ].join("\n");
}

export function stateText(id: string | undefined, state: StudyState, partial = false) {
  const show = `./ticket study show${id ? ` ${id}` : ""}`, again = partial ? `${show} --partial` : show;
  switch (state.state) {
    case "done": return studyText(state);
    case "join": return [state.reason ? `The groups could not be read: ${state.reason}.` : "Every file is read. One more sub agent finds the same problem across the files:", send(state.file), `Then: ${again}`, `Or leave that out: ${again} --no-join`].join("\n");
    case "waiting": return ["Not finished. If a sub agent has stopped, start a new one for its line:", ...state.files.map(file => `${send(file.path)}   (${file.reason})`), `Then: ${again}`, ...(partial ? [] : [`Or take what is there: ${show} --partial`])].join("\n");
  }
}

/** `study show [id]` and `study cancel [id]`; everything else starts one. */
export function studyFollowUp(args: string[], at: Place): string | undefined {
  const [action, ...rest] = args;
  if (action !== "show" && action !== "cancel") return undefined;
  const flags = rest.filter(arg => arg.startsWith("--")), ids = rest.filter(arg => !arg.startsWith("--"));
  const unknown = flags.find(flag => action === "cancel" || (flag !== "--partial" && flag !== "--no-join"));
  if (unknown || ids.length > 1) throw usageError(unknown ? "UNKNOWN_FLAG" : "UNEXPECTED_ARGUMENT", `Usage: ./ticket study ${action === "show" ? "show [id] [--partial] [--no-join]" : "cancel [id]"}`);
  if (action === "cancel") return `Study ${cancelStudy(ids[0], at)} is cancelled and its files are removed.`;
  const partial = flags.includes("--partial");
  return stateText(ids[0], readStudy(ids[0], { partial, join: !flags.includes("--no-join") }, at), partial);
}
