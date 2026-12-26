/**
 * Turns the content file of a template page and its pictures into the files that
 * are stored. The command draws the same page with the same code; what it sends is
 * checked and drawn again here, so nobody can store a page of their own making.
 */
import type { ActionCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { packImage, unpackImage } from "./image_transfer";
import type { TemplatePictureResult } from "./page_image_actions";
import { IMAGE_ERRORS } from "../shared/image-optimization";
import { pageQuestions } from "../shared/page-questions";
import type { PagePicture } from "../shared/page-templates/draw";
import { hasPrice, pagePictures, pageTitle, parsePage, problemLines } from "../shared/page-templates/parse";
import { firstPicture, paperPlaces, renderPage } from "../shared/page-templates/render";
import type { PageProblem, TemplatePage } from "../shared/page-templates/types";
import { CHAT_PICTURES } from "../shared/chat-picture";
import { isPageHtml, PAGE_SOURCE, sha256Hex, TEMPLATE_ENTRY, type PageTitle } from "../shared/ticket-pages";

/** Mistakes in the content file, each with its place, for whoever wrote it. */
export class PageContentError extends Error {
  readonly problems: string[];
  constructor(problems: readonly PageProblem[]) {
    super("PAGE_CONTENT_INVALID");
    this.problems = problemLines(problems).slice(0, 50);
  }
}

export type DrawnFile = { path: string; blob: Blob; size: number; sha256: string; rasterType?: string };
export type DrawnPage = { template: { name: string; title: PageTitle; preview?: string; priced?: true; pictures?: string[] }; ask?: ReturnType<typeof pageQuestions>; files: DrawnFile[] };

/** Small pictures share a call; the calls run side by side. */
const TOGETHER = 6, TOGETHER_BYTES = 1024 * 1024, CALLS = 3;

const PICTURE_PROBLEMS: Record<string, string> = {
  [IMAGE_ERRORS.animation]: "moves. Use a still picture",
  [IMAGE_ERRORS.format]: "is not a PNG, JPEG, WebP or AVIF picture",
};

function base64(bytes: Uint8Array) {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

async function storedFile(path: string, bytes: Uint8Array<ArrayBuffer>, rasterType?: string): Promise<DrawnFile> {
  return { path, blob: new Blob([bytes]), size: bytes.length, sha256: await sha256Hex(bytes), ...(rasterType ? { rasterType } : {}) };
}

/** The first screens a LINE group may see of a shared page. A live design's own pictures are parts of its screens, not screens. */
function chatPictures(page: TemplatePage, names: Record<string, string>) {
  const own = { ...page, parts: page.parts.filter(part => part.type !== "design") };
  return [...new Set(pagePictures(own).map(name => names[name]))].slice(0, CHAT_PICTURES);
}

export async function drawPage(ctx: ActionCtx, source: string, sent: readonly { path: string; blob: Blob }[]): Promise<DrawnPage> {
  // A plan has one file of code for its live design. It is only ever shown inside a locked frame of the page.
  const designs = Object.fromEntries(await Promise.all(sent.filter(file => isPageHtml(file.path)).map(async file => [file.path, await file.blob.text()] as const)));
  const parsed = parsePage(source, Object.fromEntries(sent.filter(file => !isPageHtml(file.path)).map(file => [file.path, { width: 0, height: 0 }])), { designs });
  if (!parsed.page) throw new PageContentError(parsed.problems);
  const { page } = parsed, inside = firstPicture(page), places = paperPlaces(page);
  // Only pictures the page shows are kept.
  const queue = pagePictures(page).map(name => sent.find(file => file.path === name)!);
  const files = new Map<string, DrawnFile>(), forPage: Record<string, PagePicture> = {}, names: Record<string, string> = {}, problems: PageProblem[] = [];
  let preview: string | undefined;

  async function keep(result: TemplatePictureResult) {
    if ("error" in result) { problems.push({ at: result.name, problem: PICTURE_PROBLEMS[result.error] ?? "could not be read as a picture" }); return; }
    const { name, type, width, height, papers } = result, bytes = new Uint8Array(await unpackImage(result.bytes));
    const hash = await sha256Hex(bytes), path = `${hash.slice(0, 16)}.${type === "image/avif" ? "avif" : "webp"}`;
    // The same picture under two names is stored once.
    files.set(path, { path, blob: new Blob([bytes]), size: bytes.length, sha256: hash, rasterType: type });
    names[name] = path;
    preview ??= result.preview;
    forPage[name] = { src: path, ...(name === inside ? { data: `data:${type};base64,${base64(bytes)}` } : {}), width, height, papers };
  }
  async function work() {
    while (queue.length) {
      const batch = queue.splice(0, 1);
      for (let bytes = batch[0].blob.size; queue.length && batch.length < TOGETHER && bytes + queue[0].blob.size <= TOGETHER_BYTES; bytes += batch.at(-1)!.blob.size) batch.push(queue.shift()!);
      const pictures = [];
      for (const { path, blob } of batch) pictures.push({ name: path, bytes: await packImage(await blob.arrayBuffer()), ...(path === inside ? { preview: true } : {}),
        places: places.filter(place => place.picture === path).map(({ box, beside }) => ({ box: [...box], beside })) });
      for (const result of await ctx.runAction(internal.page_image_actions.prepareTemplate, { pictures })) await keep(result);
    }
  }
  await Promise.all(Array.from({ length: CALLS }, work));
  if (problems.length) throw new PageContentError(problems);

  const encoder = new TextEncoder(), used = page.parts.filter(part => part.type === "design");
  // The order of the files is part of the page's identity, so it may not depend on which call came back first.
  const pictures = [...files.values()].sort((a, b) => a.path < b.path ? -1 : 1);
  return {
    template: { name: page.template, title: pageTitle(page), ...(preview ? { preview } : {}), ...(hasPrice(page) ? { priced: true as const } : { pictures: chatPictures(page, names) }) },
    ask: pageQuestions(page),
    files: [
      ...pictures,
      await storedFile(TEMPLATE_ENTRY, encoder.encode(renderPage(page, forPage))),
      // Everything needed to draw it again: the content file and the design as they were sent, and which picture became which file.
      await storedFile(PAGE_SOURCE, encoder.encode(JSON.stringify({ content: source, pictures: Object.fromEntries(Object.entries(names).sort(([a], [b]) => a < b ? -1 : 1)), ...(used.length ? { designs: Object.fromEntries(used.map(part => [part.file, part.code])) } : {}) }))),
    ],
  };
}
