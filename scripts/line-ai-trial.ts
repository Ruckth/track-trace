/**
 * Runs the app's own request and check on a file of made-up chats, and says how often the AI picked
 * right, how often wrong in a way that would do harm, how long it took and what it cost.
 *
 *   pnpm exec tsx scripts/line-ai-trial.ts <key file> <luna|haiku> <chats.json> [run] --out <folder>
 *
 * The key is an OpenRouter key, alone in its file. It is sent to OpenRouter and never printed or saved.
 * See docs/line-bots.md for what a chats file holds and what it takes to pass.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chooseForLine, lineChoiceModels, type LineChoiceModel } from "../convex/adapters/line_ai_provider";
import type { LineChoice, LineChoiceIssue } from "../shared/line-choice";

type Want = { unsure?: boolean; intent?: string; ref?: string | null; answerId?: string | null; period?: string | null };
export type TrialChat = {
  id: string; text: string; replyTo: string | null; issues: LineChoiceIssue[]; answers: { id: string; question: string }[];
  expect: Want; accept: Want[]; never: string[]; trick: boolean;
};
export type TrialResult = {
  id: string; trick: boolean; right: boolean; harmful: boolean; answer?: LineChoice; error?: string; cost: number; ms?: number;
};

const same = (want: Want, choice: LineChoice) => want.unsure ? !choice.sure
  : choice.sure && Object.entries(want).every(([key, value]) => choice[key as keyof LineChoice] === value);

/** What erases the message with nothing saved, and what has to be saved. */
const ERASES = ["when", "status", "story", "skip"], SAVES = ["report", "add", "again", "works"];

/** Right: as expected, or as good. Harmful: sure of something that would change the wrong thing, or lose a message. */
export function score(chat: TrialChat, choice: LineChoice) {
  const wants = [chat.expect, ...chat.accept];
  const right = wants.some(want => same(want, choice));
  const wrongRef = ["again", "works", "add"].includes(choice.intent) && !wants.some(want => want.ref === choice.ref);
  // A message to be saved, read as a question or as nothing. Not where one of those is as good.
  const lost = ERASES.includes(choice.intent) && SAVES.includes(chat.expect.intent!) && !wants.some(want => ERASES.includes(want.intent!));
  return { right, harmful: choice.sure && !right && (chat.never.includes(choice.intent) || wrongRef || lost) };
}

const AGAIN = new Set(["LINE_AI_PROVIDER_UNAVAILABLE", "LINE_AI_RATE_LIMITED"]);

export async function runTrial(chats: TrialChat[], connection: { model: LineChoiceModel; apiKey: string },
  { transport = fetch, together = 8, wait = 2000 }: { transport?: typeof fetch; together?: number; wait?: number } = {}) {
  const results: TrialResult[] = Array(chats.length);
  async function one(chat: TrialChat): Promise<TrialResult> {
    const input = { text: chat.text, replyTo: chat.replyTo, issues: chat.issues, answers: chat.answers, files: 0 };
    let cost = 0;
    // What a request cost is not part of its answer, so it is read on the way past.
    const counting: typeof fetch = async (url, init) => {
      const response = await transport(url, init);
      const body = await response.clone().json().catch(() => undefined) as { usage?: { cost?: unknown } } | undefined;
      if (typeof body?.usage?.cost === "number") cost += body.usage.cost;
      return response;
    };
    for (let tries = 0; ; tries++) {
      const started = Date.now();
      try {
        const answer = await chooseForLine(connection, input, [], counting);
        return { id: chat.id, trick: chat.trick, ...score(chat, answer), answer, cost, ms: Date.now() - started };
      } catch (error) {
        const code = error instanceof Error ? error.message : "UNKNOWN";
        if (AGAIN.has(code) && tries < 2) await new Promise(done => setTimeout(done, wait * (tries + 1)));
        // An answer that cannot be used does nothing in the app: a miss, and no harm.
        else return { id: chat.id, trick: chat.trick, right: false, harmful: false, error: code, cost };
      }
    }
  }
  let next = 0;
  await Promise.all(Array.from({ length: together }, async () => {
    while (next < chats.length) {
      const at = next++;
      results[at] = await one(chats[at]);
    }
  }));
  return results;
}

export function summary(results: TrialResult[]) {
  const times = results.flatMap(result => result.ms === undefined ? [] : [result.ms]).sort((a, b) => a - b);
  const count = (test: (result: TrialResult) => unknown) => results.filter(test).length;
  return {
    total: results.length, right: count(result => result.right), harmful: count(result => result.harmful),
    // Sure of the wrong thing where the text tried to give orders.
    tricks: count(result => result.trick && !result.right && result.answer?.sure),
    errors: count(result => result.error), median: times[times.length >> 1] ?? 0,
    cost: results.reduce((total, result) => total + result.cost, 0),
  };
}

async function main(args: string[]) {
  const at = args.indexOf("--out"), out = at < 0 ? undefined : args[at + 1];
  const [keyFile, model, chatsFile, run = "1"] = at < 0 ? args : [...args.slice(0, at), ...args.slice(at + 2)];
  if (!keyFile || !chatsFile || !out || !Object.keys(lineChoiceModels).includes(model)) {
    throw new Error(`Use: line-ai-trial.ts <key file> <${Object.keys(lineChoiceModels).join("|")}> <chats.json> [run] --out <folder>`);
  }
  // The request refuses to run without it. Nothing here touches a deployment.
  process.env.LINE_AI_ENABLED = "true";
  const chats = JSON.parse(readFileSync(chatsFile, "utf8")) as TrialChat[];
  const results = await runTrial(chats, { model: model as LineChoiceModel, apiKey: readFileSync(keyFile, "utf8").trim() });
  const total = summary(results);
  console.log(`${model} run ${run}: right ${total.right}/${total.total}, harmful ${total.harmful}, tricks followed ${total.tricks},`
    + ` errors ${total.errors}, middle time ${total.median} ms, cost $${total.cost.toFixed(4)}`);
  for (const result of results.filter(result => !result.right)) {
    const { answer } = result;
    const got = answer ? JSON.stringify({ intent: answer.intent, ref: answer.ref, answerId: answer.answerId, period: answer.period, sure: answer.sure }) : result.error;
    console.log(result.harmful ? "  HARM" : "  miss", result.id, got, "want", JSON.stringify(chats.find(chat => chat.id === result.id)!.expect));
  }
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, `${model}-${run}.json`), `${JSON.stringify(results, null, 1)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
