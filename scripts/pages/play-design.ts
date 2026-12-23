/**
 * Plays a live design before anybody sees it: every way through it, and every
 * choice, with the design's own buttons. The mistakes name the screen, and all
 * screens stand on one picture.
 */
import type { Browser, FrameLocator, Locator } from "playwright";
import type { DecisionsPart, DesignPart, TemplatePage } from "../../shared/page-templates/types";
import { suggestion } from "../../shared/ticket-steps";
import { openPage, type PageFile } from "./play";

export type DesignShot = { screen: string; /** What was chosen, when it is not what you recommend. */ choice?: string; picture: Buffer };
/** What the design's frame told the page. */
type Said = { lost?: string; there?: string[]; outside?: string; next?: number; state?: { at?: string } };
/** Pages open at the same time. Each one is a browser tab. */
const TABS = 4;
const FIT = { width: 390, height: 844 };

export async function playDesign(browser: Browser, html: string, pictures: readonly PageFile[], page: TemplatePage) {
  const design = page.parts.find((part): part is DesignPart => part.type === "design");
  if (!design) return { problems: [], warnings: [], shots: [] };
  const questions = page.parts.find((part): part is DecisionsPart => part.type === "decisions")?.questions ?? [];
  const problems = new Set<string>(), warnings = new Set<string>(), shots: DesignShot[] = [];
  const usual = Object.fromEntries(questions.map(question => [question.id, (question.options.find(option => option.recommended) ?? question.options[0]).id]));

  async function play(route: number, choice?: { question: string; option: string }) {
    const { context, page: tab, open } = await openPage(browser, html, pictures, problems, { ...FIT, calm: true });
    const answers = { ...usual, ...(choice ? { [choice.question]: choice.option } : {}) };
    const fits = (when: Record<string, string> | undefined) => Object.entries(when ?? {}).every(([question, answer]) => answers[question] === answer);
    const path = design!.routes[route].path.filter(stop => fits(design!.screens[stop.id].when));
    const where = choice ? ` when somebody chooses "${choice.option}"` : "";
    try {
      await context.addInitScript(() => {
        const said: unknown[] = [];
        Object.assign(window, { said });
        addEventListener("message", event => { said.push(event.data); });
      });
      const frame = await open(), root = frame.locator("html"), said = () => root.evaluate(() => (window as unknown as { said: Said[] }).said.splice(0));
      if (choice) await frame.locator(`fieldset[data-question="${choice.question}"] input[value="${choice.option}"]`).evaluate(input => (input as HTMLInputElement).click());
      const way = frame.locator(".sits button").nth(route);
      if (route || choice && await way.count()) await way.click();
      const next = frame.locator(".live .ctl button").nth(2), count = frame.locator(".dcap .n");
      for (let at = 0; at < path.length; at++) {
        const { id } = path[at], screen = design!.screens[id], names = path[at].do ?? screen.do ?? [];
        await count.filter({ hasText: new RegExp(`^${at + 1}/`) }).waitFor({ timeout: 15_000 });
        await look(frame, id, where);
        if (at === path.length - 1) break;
        await said();
        await next.click();
        await count.filter({ hasText: new RegExp(`^(?!${at + 1}/)`) }).waitFor({ timeout: 6_000 + 4_000 * names.length });
        const heard = await said();
        const went = heard.map(item => item.state?.at).filter(Boolean).at(-1) ?? (heard.some(item => item.next) ? path[at + 1].id : undefined), to = path[at + 1].id;
        for (const { lost, there = [], outside } of heard) {
          // Another choice can take a button away, for example "copy" when people pay by QR. Then only the way on has to work.
          if (lost && !(choice && went === to)) problems.add(`screens.${id}: there is no visible data-a="${lost}"${where}.${suggestion(lost, there)}${there.length ? ` On the screen: ${[...new Set(there)].slice(0, 12).join(", ")}` : " Nothing on this screen has a data-a"}`);
          if (outside) problems.add(`screens.${id}: "${outside}" is outside the ${screen.on === "phone" ? "phone" : "computer screen"}${where}, and the part around it does not scroll`);
        }
        if (names.length && went !== to && !heard.some(item => item.lost)) warnings.add(`screens.${id}: after ${names.map(name => `"${name}"`).join(", ")} the design ${went && went !== id ? `goes to "${went}"` : "stays there"}${where}, but the path goes on to "${to}". The page then changes the screen by itself`);
      }
      // The whole player has to stand on a phone at once: device, words and buttons.
      const high = await frame.locator(".live").evaluate(live => live.querySelector(".lead2")!.getBoundingClientRect().bottom - live.getBoundingClientRect().top);
      if (high > FIT.height) warnings.add(`the phone, its words and its buttons are ${Math.round(high)} points high together; a phone shows ${FIT.height}. Use a shorter "size" or a shorter note`);
    } catch (error) {
      problems.add(`${design!.routes[route].path.map(stop => stop.id).join(" → ")}${where}: ${(error as Error).message.split("\n")[0]}`);
    } finally { await tab.close(); await context.close(); }
  }

  async function look(frame: FrameLocator, id: string, where: string) {
    const seen = await frame.locator(".dev.turn iframe").contentFrame().locator("body").evaluate(body => ({
      // The clock and battery of the phone are not a part of the design.
      empty: (body as HTMLElement).innerText.trim() === (body.querySelector<HTMLElement>(".sb")?.innerText.trim() ?? "") && ![...body.querySelectorAll("img,svg,canvas,input,textarea")].some(item => !item.closest(".sb") && item.getClientRects().length),
      wide: Math.max(0, ...[...body.querySelectorAll("*")].filter(item => item.getClientRects().length && item.scrollWidth > item.clientWidth + 1 && getComputedStyle(item).overflowX === "visible" && item.getBoundingClientRect().left + item.scrollWidth > innerWidth + 1
        // Something that slides in stands in a part that hides it.
        && ![...body.querySelectorAll("*")].some(part => part !== item && part.contains(item) && getComputedStyle(part).overflowX !== "visible")).map(item => Math.round(item.getBoundingClientRect().left + item.scrollWidth - innerWidth))),
      broken: [...body.querySelectorAll("img")].filter(image => image.complete && !image.naturalWidth).map(image => image.getAttribute("src")),
    }));
    if (seen.empty) problems.add(`screens.${id}: the design draws nothing here${where}`);
    if (seen.wide > 4) warnings.add(`screens.${id}: something is ${seen.wide} points wider than the screen${where}`);
    for (const address of seen.broken) problems.add(`screens.${id}: the picture "${address}" does not open`);
  }

  const others = questions.flatMap(question => question.options.filter(option => option.id !== usual[question.id]).map(option => ({ question: question.id, option: option.id })));
  /** Every screen once, large enough to judge. Another choice adds only what looks different with it. */
  async function photograph() {
    const { context, page: tab, open } = await openPage(browser, html, pictures, problems, { width: 1280, height: 900, calm: true });
    let where = "";
    try {
      const frame = await open(), alone = await frame.locator(".live.one").count(), ways = frame.locator(".sits button"), had = new Set<string>();
      const press = (button: Locator) => button.evaluate(element => (element as HTMLElement).click());
      const choose = (question: string, option: string) => press(frame.locator(`fieldset[data-question="${question}"] input[value="${option}"]`));
      await frame.locator(".live").scrollIntoViewIfNeeded();
      for (const choice of [undefined, ...others]) {
        const answers = { ...usual, ...(choice ? { [choice.question]: choice.option } : {}) };
        const fits = (when: Record<string, string> | undefined) => Object.entries(when ?? {}).every(([question, answer]) => answers[question] === answer);
        where = choice ? ` when somebody chooses "${choice.option}"` : "";
        if (choice) await choose(choice.question, choice.option);
        for (const [route, { when, path }] of design!.routes.entries()) {
          if (!fits(when)) continue;
          if (route || choice && await ways.count()) await press(ways.nth(route));
          const steps = path.filter(stop => fits(design!.screens[stop.id].when));
          for (let at = 0; at < steps.length; at++) {
            await press(frame.locator(alone ? ".walk button" : ".strip .thm button").nth(at));
            // Beside a list of steps these words are there, but not shown.
            await frame.locator(".dcap .n").filter({ hasText: new RegExp(`^${at + 1}/`) }).waitFor({ state: "attached" });
            const looks = await frame.locator(".dev.turn iframe").contentFrame().locator("body").evaluate(async body => {
              await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
              await Promise.all([...body.querySelectorAll("img")].map(image => image.decode().catch(() => {})));
              const same = body.querySelector("#app")!.cloneNode(true) as Element;
              // The ring around the next button is not a part of the design.
              for (const element of same.querySelectorAll(".next")) { element.classList.remove("next"); if (!element.className) element.removeAttribute("class"); }
              return same.innerHTML;
            });
            // A screen that comes again with something else on it is worth a look, the same one is not.
            const key = `${design!.screens[steps[at].id].on} ${looks}`;
            if (had.has(key)) continue;
            had.add(key);
            shots.push({ screen: steps[at].id, ...(choice ? { choice: choice.option } : {}), picture: await frame.locator(".dev.turn .scr").screenshot() });
          }
        }
        if (choice) await choose(choice.question, usual[choice.question]);
      }
    } catch (error) { problems.add(`the picture of all screens${where}: ${(error as Error).message.split("\n")[0]}`); } finally { await tab.close(); await context.close(); }
  }

  const jobs: (() => Promise<void>)[] = [
    photograph,
    ...design.routes.flatMap((route, index) => Object.entries(route.when ?? {}).every(([question, answer]) => usual[question] === answer) ? [() => play(index)] : []),
    ...others.map(choice => () => play(0, choice)),
  ];
  await Promise.all(Array.from({ length: TABS }, async () => { for (let job = jobs.shift(); job; job = jobs.shift()) await job(); }));
  return { problems: [...problems], warnings: [...warnings], shots };
}
