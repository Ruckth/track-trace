import { CLIENT, type ClientFile } from "./client.generated";
import { boxKey, Drawing, type PagePictures } from "./draw";
import { html, jsonScript, trusted, type Html } from "./html";
import { pagePictures, partViews } from "./parse";
import { drawChecks, drawCompare, drawLinks, drawNeeds, drawNumbers } from "./parts/facts";
import { drawHeat } from "./parts/heat";
import { drawStart, drawStates } from "./parts/guide";
import { drawHelp } from "./parts/help";
import { drawMatch } from "./parts/match";
import { drawPairs } from "./parts/pairs";
import { drawChips, drawDecisions, drawDesign, drawFlow, drawMerge, drawMoney, drawStages, drawTech } from "./parts/plan";
import { drawSteps } from "./parts/steps";
import { drawTasks } from "./parts/tasks";
import { countTasks } from "./tasks";
import { STYLES, type StyleFile } from "./styles.generated";
import { LANGUAGE_NAMES, pageDate } from "./words";
import type { Box, PagePart, PartType, TemplatePage } from "./types";

type Part<T extends PartType> = Extract<PagePart, { type: T }>;
type Needs = { styles: readonly StyleFile[]; scripts: readonly ClientFile[] };
type PartRule<T extends PartType> = Needs & { draw: (draw: Drawing, part: Part<T>) => Html; /** What only some of these parts need. */ more?: (part: Part<T>) => Needs | false };
const CAMERA: Needs = { styles: ["stage", "cam"], scripts: ["deeds", "stage", "cam"] };

/** What each part needs. A page carries only the styles and scripts of the parts it has. */
const PARTS: { [T in PartType]: PartRule<T> } = {
  steps: { styles: ["stage", "steps"], scripts: ["core", "deeds", "stage", "player"], draw: drawSteps },
  start: { styles: ["start"], scripts: ["core"], draw: drawStart },
  states: { styles: ["states"], scripts: [], draw: drawStates },
  help: { styles: ["proof", "help"], scripts: ["core", "help"], draw: drawHelp, more: part => part.items.some(item => item.look) && CAMERA },
  compare: { styles: ["compare"], scripts: [], draw: drawCompare },
  numbers: { styles: ["numbers"], scripts: ["core", "numbers"], draw: drawNumbers },
  tasks: { styles: ["proof", "fold", "tasks"], scripts: ["core"], draw: drawTasks, more: part => countTasks(part).rows.some(row => row.state === "now" && !!row.task.say) && { styles: ["share"], scripts: ["apps", "tasks"] } },
  pairs: { styles: ["stage", "cam", "proof", "pairs"], scripts: ["core", "deeds", "stage", "cam", "pairs"], draw: drawPairs },
  match: { styles: ["fold", "match"], scripts: ["core"], draw: drawMatch },
  heat: { styles: ["stage", "heat", "tech"], scripts: ["core", "deeds", "stage", "heat"], draw: drawHeat },
  checks: { styles: ["checks"], scripts: [], draw: drawChecks },
  needs: { styles: ["needs"], scripts: [], draw: drawNeeds },
  links: { styles: ["links"], scripts: [], draw: drawLinks },
  design: { styles: ["design", "lead"], scripts: ["core", "choices", "design"], draw: drawDesign },
  decisions: { styles: ["decisions"], scripts: ["core", "choices"], draw: drawDecisions },
  merge: { styles: ["merge"], scripts: ["core", "merge"], draw: drawMerge },
  flow: { styles: ["flow", "lead"], scripts: ["core", "choices", "flow"], draw: drawFlow },
  stages: { styles: ["stages"], scripts: ["core", "stages"], draw: drawStages },
  money: { styles: ["money"], scripts: ["core", "choices", "sums", "money"], draw: drawMoney },
  chips: { styles: ["chips"], scripts: [], draw: drawChips },
  tech: { styles: ["tech"], scripts: ["core"], draw: drawTech },
};

/** The picture that is part of the page file itself, so the first thing a reader sees needs no second trip. A design gets its pictures by address. */
export const firstPicture = (page: TemplatePage): string | undefined => pagePictures({ ...page, parts: page.parts.filter(part => part.type !== "design") })[0];

/** A place whose colour the page needs: typed text is covered with it first. A new photo takes the colour beside it, because the list grows. */
export type PaperPlace = { picture: string; box: Box; beside: boolean };
export function paperPlaces(page: TemplatePage): PaperPlace[] {
  const places = page.parts.flatMap(part => partViews(part).flatMap(({ picture, act, on }) => on && (act === "type" || act === "attach") ? [{ picture, box: on, beside: act === "attach" }] : []));
  return [...new Map(places.map(place => [`${place.picture} ${boxKey(place.box)}`, place])).values()];
}

/** Draws the whole page as one HTML file. The same input always gives the same text. */
export function renderPage(page: TemplatePage, pictures: PagePictures): string {
  const draw = new Drawing(page, pictures);
  const blocks = page.parts.map((part, index) => {
    const rule = PARTS[part.type] as PartRule<PartType>;
    // Without a heading of its own, the first player shares the line of the summary.
    const lift = index === 0 && part.type === "steps" && !part.heading && !page.status;
    return html`<section class="block${lift ? " lift" : ""}" data-part="${part.type}">${rule.draw(draw, part as Part<PartType>)}</section>`;
  });
  const status = page.status && html`<ul class="stat">${page.status.map(item => html`<li${!item.done && html` class="wait"`}>${draw.icon(item.done ? "circle-check" : "circle-dashed")}<span>${draw.text(item.label)}<span class="vh">: ${draw.word(item.done ? "done" : "notDone")}</span></span></li>`)}</ul>`;
  const languages = draw.two && html`<span class="seg langs js-only" role="group"${draw.label("language")}>${draw.languages.map((language, index) => html`<button type="button" data-language="${language}" lang="${language}" aria-pressed="${index === 0 ? "true" : "false"}">${LANGUAGE_NAMES[language]}</button>`)}</span>`;
  // Somebody may want a guide on the wall beside the till.
  const print = page.template === "guide" && html`<button class="sq print js-only" type="button"${draw.label("print")}>${draw.icon("printer")}</button>`;
  const body = html`<main class="page"><div class="in"><div class="top"><span>${draw.languages.map(language => draw.two ? html`<span lang="${language}">${pageDate(page.date, language)}</span>` : pageDate(page.date, language))}</span><div class="tools">${print}${languages}</div></div><h1>${draw.text(page.title)}</h1><p class="sum">${draw.text(page.summary)}</p>${status}${blocks}</div></main>`;

  const needs = page.parts.flatMap(part => { const rule = PARTS[part.type] as PartRule<PartType>; return [rule, rule.more?.(part as Part<PartType>) || []].flat(); });
  const styles = (["base", ...new Set(needs.flatMap(rule => rule.styles))] as StyleFile[]).map(name => STYLES[name]).join("");
  const wanted = new Set<ClientFile>(needs.flatMap(rule => rule.scripts));
  if (draw.two) wanted.add("core");
  // The files stand in the order they need each other.
  const scripts = wanted.size ? (Object.keys(CLIENT) as ClientFile[]).filter(name => wanted.has(name) || name === "boot").map(name => CLIENT[name]).join("") : "";
  const shown = new Set(page.parts.flatMap(part => partViews(part).map(view => view.picture)));
  const data = Object.fromEntries([...shown].map(name => {
    const picture = draw.picture(name);
    return [name, { src: draw.isInside(name) ? "" : picture.src, w: picture.width, h: picture.height }];
  }));
  return html`<!doctype html>
<html lang="${draw.language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>${draw.plain(page.title, draw.language)}</title><style>${trusted(styles)}</style>${scripts && html`<script>document.documentElement.className="js"</script>`}</head>
<body>${draw.sprite()}${body}
${scripts && html`<script type="application/json" id="pictures">${jsonScript(data)}</script><script>${trusted(`(()=>{${scripts}})()`)}</script>`}</body></html>
`.text;
}
