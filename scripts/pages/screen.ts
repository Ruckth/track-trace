/**
 * One screen of the running app. It finds a thing by its name, does the action a
 * person would do, takes the picture and measures where everything is. It never
 * guesses: no match or two matches stop with what is on the screen.
 */
import type { Browser, BrowserContext, FileChooser, Locator, Page } from "playwright";
import type { Act, AreaKind, Box, PageDevice, PageLanguage, TargetKind } from "../../shared/page-templates/types";
import { letterDistance } from "../../shared/ticket-steps";
import { EXIT, TicketCliError } from "../ticket/errors";
import { copyScreen, type CopiedScreen } from "./copy-screen";
import { localAddress, personNamed, type PageStage } from "./stage-file";

type Rect = { x: number; y: number; width: number; height: number };
type Role = Parameters<Page["getByRole"]>[0];
export type ScreenOptions = { as?: string; device: PageDevice; lang: PageLanguage };
export type ScreenMove = { act: Act; target?: string; in?: string; value?: string; file?: { name: string; bytes: Buffer } };
export type Measured = { act: Act; shot: Buffer; spot: Box; on?: Box; from?: Box; /** The whole screen before the action. */ before?: Buffer; /** Words that are other ones the next time, such as the time. */ loose: Box[]; warnings: string[] };

const DEVICES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true },
  computer: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 },
} as const;
const ROLES: Record<Exclude<TargetKind, "text">, readonly Role[]> = {
  button: ["button"], field: ["textbox", "searchbox", "combobox", "spinbutton"], switch: ["switch"], check: ["checkbox"], radio: ["radio"], tab: ["tab"], link: ["link"],
  menu: ["menuitem", "menuitemradio", "menuitemcheckbox", "option"], image: ["img"],
};
const AREAS: Record<AreaKind, readonly Role[]> = {
  dialog: ["dialog", "alertdialog"], region: ["region", "main", "complementary"], group: ["group", "radiogroup"], list: ["list", "table", "grid"], item: ["listitem", "row", "article"], form: ["form", "search"], tabs: ["tablist"], nav: ["navigation"],
};
const KIND_OF = new Map<string, string>(Object.entries(ROLES).flatMap(([kind, roles]) => roles.map(role => [role, kind] as const)));
const AREA_OF = new Map<string, string>(Object.entries(AREAS).flatMap(([kind, roles]) => roles.map(role => [role, kind] as const)));
/** Space around the marked control, in points of the screen. */
const PAD = 5;
const FIRST_WAIT = 8_000, WAIT = 6_000;

/** The page file asks for something the screen does not have. */
export class ScreenStop extends Error {}

export type ScreenCopy = CopiedScreen;

export async function startBrowser(): Promise<Browser> {
  const { chromium } = await import("playwright");
  try { return await chromium.launch(); } catch (error) {
    throw new TicketCliError("PAGE_BROWSER_MISSING", "The browser that takes the pictures does not start.", EXIT.auth, `Run \`pnpm exec playwright install chromium\`. (${(error as Error).message.split("\n")[0].slice(0, 160)})`);
  }
}

const split = (value: string) => { const at = value.indexOf(":"); return [value.slice(0, at), value.slice(at + 1).trim()] as const; };

/** The three names on the screen that are most like the asked one. */
export function closestNames(asked: string, names: readonly string[]) {
  const word = split(asked)[1].toLowerCase();
  const far = (name: string) => { const other = split(name)[1].toLowerCase(); return other.includes(word) || word.includes(other) ? Math.abs(other.length - word.length) / 10 : letterDistance(word, other); };
  const near = [...names].sort((a, b) => far(a) - far(b)).slice(0, 3);
  return near.length ? ` Closest: ${near.map(name => JSON.stringify(name.slice(0, 80))).join(", ")}` : " The screen has no names yet";
}

/** Something that looks like a real person's data must not end up on a page. */
function realData(text: string) {
  const found: string[] = [];
  const phone = /(?<![\d-])0[689]\d[- ]?\d{3}[- ]?\d{4}(?!\d)/.exec(text)?.[0];
  if (phone && !/^0?(\d)\1+$/.test(phone.replace(/\D/g, "").slice(1))) found.push(`a phone number is on the screen (${phone.slice(0, 3)}…)`);
  const email = [...text.matchAll(/[\w.+-]+@([\w-]+\.)+\w+/g)].map(match => match[0]).find(address => !/@(?:[\w-]+\.)*(?:example\.\w+|\w*\.?(?:test|example|local|invalid))$/i.test(address));
  if (email) found.push(`an email address is on the screen (${email.slice(0, 2)}…)`);
  return found.map(line => `${line}. Use sample data`);
}

export class Screen {
  private fresh = true;
  private chooser: FileChooser | undefined;
  private constructor(private readonly stage: PageStage, private readonly context: BrowserContext, private readonly page: Page, private readonly options: ScreenOptions) {}

  /** `size`: another screen than the usual one of that device. */
  static async open(browser: Browser, stage: PageStage, options: ScreenOptions, size?: { width: number; height: number }) {
    const context = await browser.newContext({
      ...DEVICES[options.device], ...(size ? { viewport: size, deviceScaleFactor: 1 } : {}), locale: options.lang === "th" ? "th-TH" : "en-US", timezoneId: "Asia/Bangkok", reducedMotion: "reduce", colorScheme: "light",
    });
    try {
      // The first route that was added is asked last, so a stage can still answer its own addresses.
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        return ["data:", "blob:"].includes(url.protocol) || ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ? route.continue() : route.abort();
      });
      await stage.network?.(context);
      // Names that a compiler puts around functions do not exist in the page.
      await context.addInitScript("globalThis.__name = fn => fn");
      if (options.as !== undefined) await personNamed(stage, options.as, "")(context);
      await stage.language?.(context, options.lang);
      const page = await context.newPage();
      page.setDefaultTimeout(WAIT);
      const screen = new Screen(stage, context, page, options);
      // Listening keeps the computer's own window for choosing a file closed.
      page.on("filechooser", chooser => { screen.chooser = chooser; });
      return screen;
    } catch (error) {
      await context.close();
      throw error;
    }
  }
  close() { return this.context.close(); }

  /** An address in the app, or a prepared screen: `scene:resolved`. */
  static async address(stage: PageStage, value: string, lang: PageLanguage) {
    if (value.startsWith("scene:")) {
      const name = value.slice(6), scene = stage.scenes?.[name], known = Object.keys(stage.scenes ?? {});
      if (!scene) throw new ScreenStop(`"${name}" is not a prepared screen. ${known.length ? `There are: ${known.join(", ")}` : "This project has none"}`);
      value = await scene({ language: lang });
    }
    return localAddress(/^https?:\/\//.test(value) ? value : new URL(value, stage.address).href);
  }

  async go(url: URL) {
    this.chooser = undefined;
    const answer = await this.page.goto(url.href, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch((error: Error) => {
      throw new TicketCliError("PAGE_STAGE_CLOSED", `${url.origin} does not answer.`, EXIT.auth, this.stage.start ? `Start it: ${this.stage.start}` : `Start the app. (${error.message.split("\n")[0].slice(0, 120)})`);
    });
    if (answer && answer.status() >= 400) throw new ScreenStop(`${url.pathname} answers ${answer.status()}`);
    this.fresh = true;
    await this.still();
    await this.arrived();
  }

  /** Small things of a new screen, such as a dot for news, come a moment after the rest. */
  private async arrived(quiet = 400, most = 3000) {
    await this.page.evaluate(([quiet, most]) => new Promise<void>(done => {
      const finish = () => { watch.disconnect(); clearTimeout(timer); clearTimeout(end); done(); };
      const watch = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(finish, quiet); }), end = setTimeout(finish, most);
      let timer = setTimeout(finish, quiet);
      watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    }), [quiet, most] as const);
    await this.still();
  }

  /** Waits until nothing moves, nothing loads and every picture is there. Three seconds at most, eight while a part of the screen says it is loading. A busy button may stay busy. */
  private async still(most = 3000) {
    await this.page.evaluate(most => document.fonts.ready.then(() => new Promise<void>(done => {
      const ends = performance.now() + most;
      let last = "", same = 0;
      const look = () => {
        const parts = [...document.querySelectorAll("button,input,textarea,img,a,h1,h2,h3,p,[role]")].slice(0, 400);
        const now = parts.map(part => { const box = part.getBoundingClientRect(); return `${box.x},${box.y},${box.width}`; }).join();
        const loading = [...document.querySelectorAll("[aria-busy=true],[role=progressbar]:not([aria-valuenow]),[class*=spinner i],[class*=loader i],[class*=skeleton i],[class*=animate-spin],[class*=animate-pulse]")]
          .some(part => !part.closest("button") && part.getClientRects().length > 0);
        const busy = loading || [...document.images].some(image => !image.complete && image.getBoundingClientRect().top < innerHeight)
          || document.getAnimations().some(animation => animation.playState === "running" && Number.isFinite(Number(animation.effect?.getComputedTiming().endTime)));
        same = now === last && !busy ? same + 1 : 0;
        last = now;
        if (same >= 5 || performance.now() > (loading ? ends + 5000 : ends)) done(); else requestAnimationFrame(look);
      };
      look();
    })), most);
  }

  private roles(scope: Page | Locator, roles: readonly Role[], name: string) {
    return roles.map(role => scope.getByRole(role, { name, exact: true })).reduce((all, one) => all.or(one));
  }
  /** People read other words on some controls than a screen reader says; both are right. */
  private readAs(scope: Page | Locator, roles: readonly Role[], name: string) {
    const text = this.page.getByText(name, { exact: true });
    const inside = roles.map(role => scope.getByRole(role).filter({ has: text }).or(scope.getByRole(role).and(text))).reduce((all, one) => all.or(one));
    // A part that folds open is pressed like a button, but has no such role.
    const folds = scope.locator("summary");
    return roles.includes("button") ? inside.or(folds.filter({ has: text })).or(folds.and(text)) : inside;
  }
  private async visible(locator: Locator) {
    const shown: Locator[] = [];
    for (const item of await locator.all()) if (await item.isVisible()) shown.push(item);
    return shown;
  }

  /** The part of the screen to look in. */
  private async area(name: string | undefined): Promise<Page | Locator> {
    if (name === undefined) return this.page;
    const [kind, words] = split(name) as readonly [AreaKind, string];
    // A row or a list entry has no name of its own; its text says which one it is.
    const all = kind === "item" ? AREAS.item.map(role => this.page.getByRole(role).filter({ hasText: words })).reduce((some, one) => some.or(one)) : this.roles(this.page, AREAS[kind], words);
    await all.first().waitFor({ timeout: this.fresh ? FIRST_WAIT : WAIT }).catch(() => {});
    const shown = await this.visible(all);
    if (shown.length === 1) return shown[0];
    // Of rows inside rows, the smallest one is meant.
    if (shown.length > 1 && kind === "item") return shown[shown.length - 1];
    throw new ScreenStop(shown.length ? `"in": "${name}" is there ${shown.length} times` : `no "${name}" on this screen.${closestNames(name, (await this.listed()).areas)}`);
  }

  private async find(target: string, area: string | undefined): Promise<Locator> {
    const [kind, name] = split(target) as readonly [TargetKind, string], scope = await this.area(area);
    const all = kind === "text" ? scope.getByText(name, { exact: true }) : this.roles(scope, ROLES[kind], name);
    const words = kind === "text" ? all : this.readAs(scope, ROLES[kind], name);
    await all.or(words).first().waitFor({ timeout: this.fresh ? FIRST_WAIT : WAIT }).catch(() => {});
    this.fresh = false;
    let shown = await this.visible(all);
    if (!shown.length) shown = await this.visible(words);
    if (shown.length === 1) {
      if (kind !== "text" && kind !== "image") {
        // It can still be busy with what was pressed before.
        for (const end = Date.now() + WAIT; !await shown[0].isEnabled(); await new Promise(done => setTimeout(done, 100))) if (Date.now() > end) throw new ScreenStop(`"${target}" cannot be pressed now`);
      }
      return shown[0];
    }
    const { names, groups } = await this.listed();
    if (!shown.length) throw new ScreenStop(`no "${target}" on this screen.${closestNames(target, names)}`);
    // Only a part with exactly one of them helps.
    const parts = groups.filter(group => group.area && group.area !== area && group.names.some(item => item.name === target && item.count === 1)).slice(0, 3);
    throw new ScreenStop(`"${target}" is there ${shown.length} times${area ? ` in "${area}"` : ""}. ${parts.length ? `Add "in", for example ${parts.map(part => `"in": ${JSON.stringify(part.area)}`).join(" or ")}` : "No part of the screen has only one. Name something beside it, or the row it is in"}`);
  }

  private percent(box: Rect): Box {
    const { width, height } = DEVICES[this.options.device].viewport, round = (value: number) => Math.round(value * 100) / 100;
    const left = Math.max(0, box.x), top = Math.max(0, box.y);
    return [round(left / width * 100), round(top / height * 100), round((Math.min(width, box.x + box.width) - left) / width * 100), round((Math.min(height, box.y + box.height) - top) / height * 100)];
  }
  private around(box: Rect, pad = PAD) { return this.percent({ x: box.x - pad, y: box.y - pad, width: box.width + 2 * pad, height: box.height + 2 * pad }); }

  /**
   * The part people see. A hidden input has a label around it, a button may cover its
   * whole row, and a line of text ends where its words end.
   */
  private body(locator: Locator, text = false) {
    return locator.evaluate((element, text) => {
      const box = ({ x, y, width, height }: DOMRect) => ({ x, y, width, height });
      if (text) {
        const range = document.createRange();
        range.selectNodeContents(element);
        return box(range.getBoundingClientRect());
      }
      const over = getComputedStyle(element, "::after"), row = element instanceof HTMLElement && getComputedStyle(element).position === "static" ? element.offsetParent : undefined;
      if (row && over.content !== "none" && over.position === "absolute" && [over.top, over.right, over.bottom, over.left].every(side => side === "0px")) return box(row.getBoundingClientRect());
      const shown = element.matches("input[type=radio],input[type=checkbox]") ? element.closest("label") ?? (element as HTMLInputElement).labels?.[0] ?? element : element;
      return box(shown.getBoundingClientRect());
    }, text);
  }
  /** The knob or the tick box alone, without its words. */
  private knob(locator: Locator) {
    return locator.evaluate(element => {
      const size = (item: Element) => item.getBoundingClientRect(), seen = (item: Element) => { const box = size(item); return box.width >= 10 && box.height >= 10 && box.width <= 90 && box.height <= 60 && Number(getComputedStyle(item).opacity) > 0.05; };
      const label = element.closest("label");
      const found = [element, ...(element.matches("input") ? label?.querySelectorAll("*") ?? [] : element.querySelectorAll("*"))].find(item => seen(item) && !item.textContent?.trim()) ?? element;
      const { x, y, width, height } = size(found);
      return { x, y, width, height };
    });
  }
  /** Where the typed words are, not the whole field. */
  private words(locator: Locator) {
    return locator.evaluate(element => {
      const box = element.getBoundingClientRect(), style = getComputedStyle(element);
      if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const { x, y, width, height } = range.getBoundingClientRect();
        return { x, y, width, height };
      }
      const pen = document.createElement("canvas").getContext("2d")!;
      pen.font = style.font;
      const left = parseFloat(style.paddingLeft) + parseFloat(style.borderLeftWidth), inner = box.width - left - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.45, widths = element.value.split("\n").map(text => pen.measureText(text).width);
      const lines = element instanceof HTMLTextAreaElement ? widths.reduce((sum, width) => sum + Math.max(1, Math.ceil(width / inner)), 0) : 1;
      const height = Math.min(lines * line, box.height), top = element instanceof HTMLTextAreaElement ? parseFloat(style.paddingTop) + parseFloat(style.borderTopWidth) : (box.height - height) / 2;
      return { x: box.x + left, y: box.y + top, width: Math.min(lines > 1 ? inner : Math.max(...widths) + 2, inner), height };
    });
  }
  /** What was chosen before, in the same group. */
  private chosen(locator: Locator) {
    return locator.evaluate(element => {
      const group = element.closest("[role=radiogroup],[role=tablist],[role=group],fieldset") ?? element.parentElement?.parentElement;
      const before = [...group?.querySelectorAll("[aria-pressed=true],[aria-selected=true],[aria-checked=true],input:checked") ?? []].find(item => item !== element);
      const shown = before && (before.closest("label") ?? before);
      if (!shown) return undefined;
      const { x, y, width, height } = shown.getBoundingClientRect();
      return width > 4 && height > 4 ? { x, y, width, height } : undefined;
    });
  }

  private async show(locator: Locator) {
    await locator.evaluate(element => {
      const box = (element.closest("label") ?? element).getBoundingClientRect();
      if (box.top < 60 || box.bottom > innerHeight - 40 || box.left < 0 || box.right > innerWidth) element.scrollIntoView({ block: "center", inline: "nearest" });
    });
    await this.still();
  }
  private photo(clean = false) {
    return this.page.screenshot({ animations: "disabled", caret: "hide", ...(clean ? { style: "::placeholder{color:transparent!important}" } : {}) });
  }
  /** The picture, and where it has times, dates and numbers of Tickets: they change by themselves. */
  private async picture() {
    const loose = await this.page.evaluate(() => {
      const other = /\d{1,2}[:.]\d{2}(?!\d)|\b[A-Z]{2,}-?\d{3,}|\d+\s*(?:sec|min|hour|day|week|month|ago|วินาที|นาที|ชั่วโมง|ชม|วัน|สัปดาห์|เดือน)|\d{1,2}\s*(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec|ม\.ค|ก\.พ|มี\.ค|เม\.ย|พ\.ค|มิ\.ย|ก\.ค|ส\.ค|ก\.ย|ต\.ค|พ\.ย|ธ\.ค)|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s*\d|\d{1,4}[-/]\d{1,2}[-/]\d{1,4}|just now|yesterday|today|เมื่อสักครู่|เมื่อวาน|วันนี้/i;
      const found: { x: number; y: number; width: number; height: number }[] = [], walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), range = document.createRange();
      for (let node = walk.nextNode(); node && found.length < 60; node = walk.nextNode()) {
        if (!other.test(node.textContent!) && !node.parentElement!.closest("time")) continue;
        range.selectNodeContents(node);
        for (const { x, y, width, height } of range.getClientRects()) if (width > 2 && height > 2 && x < innerWidth && y < innerHeight && x + width > 0 && y + height > 0) found.push({ x, y, width, height });
      }
      return found;
    });
    return { shot: await this.photo(), loose: loose.map(box => this.around(box, 4)) };
  }
  private async press(locator: Locator) {
    const label = await locator.evaluate(element => element.matches("input") && !!element.closest("label"));
    // A drawn tick box covers its input, so a person presses the label.
    const pressed = label ? locator.locator("xpath=ancestor::label[1]") : locator;
    await (this.options.device === "phone" ? pressed.tap() : pressed.click());
  }
  /** The mark must be on the thing itself. A notice that covers it goes away after a moment. */
  private async uncovered(locator: Locator, target: string) {
    const free = () => locator.evaluate(element => {
      const shown = element.closest("label") ?? element, box = shown.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return !!top && (shown.contains(top) || top.contains(element));
    });
    for (const ends = Date.now() + WAIT; !await free(); await this.page.waitForTimeout(250)) {
      if (Date.now() > ends) throw new ScreenStop(`something covers "${target}"`);
    }
  }

  /** Does one move and measures it. Pressing comes after the picture, so the reader sees what to press. */
  async perform(move: ScreenMove): Promise<Measured> {
    try { return await this.act(move); } catch (error) {
      if (error instanceof Error && error.name === "TimeoutError") throw new ScreenStop(`"${move.target ?? move.act}" went away or moved before it could be used. The screen may have gone on by itself; then leave this move out`);
      throw error;
    }
  }

  private async act({ act, target, in: area, value, file }: ScreenMove): Promise<Measured> {
    await this.still();
    if (act === "attach") return await this.attach(file!, target, area);
    const found = await this.find(target!, area), text = target!.startsWith("text:");
    await this.show(found);
    const from = act === "pick" ? await this.chosen(found) : undefined;
    let before: Buffer | undefined, on: Rect | undefined, done: Act = act;
    if (act === "type") {
      await found.fill("");
      await this.still();
      before = await this.photo(true);
      await found.fill(value!);
      await found.blur();
      await this.still();
      on = await this.words(found);
    } else if (act === "switch" || act === "check") {
      before = await this.photo();
      await this.press(found);
      await this.still();
      on = await this.knob(found);
      // Some switches are drawn as a tick box.
      done = on.width < on.height * 1.35 ? "check" : "switch";
    } else if (act === "pick") {
      await this.press(found);
      // A choice can go on to the next question by itself, so its picture comes at once.
      await this.still(250);
    } else if (act === "copy") on = await this.body(found, text);
    if (!text) await this.uncovered(found, target!);
    const box = await this.body(found, text);
    const measured: Measured = { act: done, ...await this.picture(), spot: this.around(box), ...(on ? { on: this.percent(on) } : {}), ...(from ? { from: this.around(from, 3) } : {}), ...(before ? { before } : {}), warnings: await this.warnings() };
    if (act === "tap" || act === "copy" && !text) await this.press(found);
    return measured;
  }

  /** A new photo needs no name: it is the picture that was not there before. */
  private async attach(file: { name: string; bytes: Buffer }, target: string | undefined, area: string | undefined): Promise<Measured> {
    const scope = await this.area(area), before = await this.photo();
    await this.page.evaluate(() => { (window as unknown as { seenImages: Set<Element> }).seenImages = new Set(document.images); });
    const payload = { name: file.name, mimeType: /\.jpe?g$/i.test(file.name) ? "image/jpeg" : /\.webp$/i.test(file.name) ? "image/webp" : "image/png", buffer: file.bytes };
    if (this.chooser) await this.chooser.setFiles(payload);
    else {
      const inputs = scope.locator("input[type=file]"), count = await inputs.count();
      if (count !== 1) throw new ScreenStop(count ? `${count} places take a file. First "tap" the button that chooses the file` : 'nothing on this screen takes a file. First "tap" the button that chooses the file');
      await inputs.setInputFiles(payload);
    }
    this.chooser = undefined;
    let shown: Locator;
    if (target !== undefined) shown = await this.find(target, area);
    else {
      const mark = "data-new-photo";
      const appeared = await this.page.waitForFunction(mark => {
        const seen = (window as unknown as { seenImages: Set<Element> }).seenImages;
        const fresh = [...document.images].filter(image => !seen.has(image) && image.complete && image.getBoundingClientRect().width > 15)
          .sort((a, b) => b.getBoundingClientRect().width - a.getBoundingClientRect().width)[0];
        fresh?.setAttribute(mark, "");
        return !!fresh;
      }, mark, { timeout: WAIT }).catch(() => undefined);
      if (!appeared) throw new ScreenStop('no new photo came up. Name it with "target", for example "image:slip.png"');
      shown = this.page.locator(`[${mark}]`);
      await this.show(shown);
      const box = await this.body(shown), measured = { act: "attach" as const, ...await this.picture(), spot: this.around(box), on: this.percent(box), before, warnings: await this.warnings() };
      await shown.evaluate((element, mark) => element.removeAttribute(mark), mark);
      return measured;
    }
    await this.show(shown);
    const box = await this.body(shown);
    return { act: "attach", ...await this.picture(), spot: this.around(box), on: this.percent(box), before, warnings: await this.warnings() };
  }

  private async warnings() {
    return realData(await this.page.evaluate(() => [document.body.innerText, ...[...document.querySelectorAll<HTMLInputElement>("input:not([type=hidden]),textarea")].map(field => field.value)].join("\n")));
  }

  /**
   * Every name on the screen, as it is written in a page file, and the parts they are
   * in. A thing with other words for screen readers gets the words people read, because
   * the hidden ones can hold a number that changes. `icon`: there are no words to read.
   */
  async listed() {
    type Name = { name: string; count: number; shows?: string; icon?: boolean };
    const groups = new Map<string, Map<string, Name>>([["", new Map()]]), plain = new Set<string>(), open: { depth: number; area: string }[] = [];
    let last: { depth: number; item: Name } | undefined;
    for (const line of (await this.page.locator("body").ariaSnapshot()).split("\n")) {
      const [, spaces, rest] = /^( *)- (.*)$/.exec(line) ?? [];
      if (rest === undefined) continue;
      if (rest.startsWith("/placeholder: ")) { if (last?.item.name.startsWith("field:")) last.item.shows = rest.slice(14).replace(/^"(.*)"$/, "$1"); continue; }
      // The whole part before the value is quoted when a name has a colon.
      const part = rest.startsWith("'") ? rest.slice(1).replace(/''/g, "\0").replace("'", "").replace(/\0/g, "'") : rest, depth = spaces.length;
      const [, role, name, value = ""] = /^([a-z]+)(?: ("(?:[^"\\]|\\.)*"))?(?: \[[^\]]*\])*:? ?(.*)$/.exec(part) ?? [];
      while (open.length && open[open.length - 1].depth >= depth) open.pop();
      if (last && last.depth >= depth) last = undefined;
      if (!role) continue;
      const text = value.replace(/^"(.*)"$/, "$1").trim();
      let words = "";
      try { words = name ? (JSON.parse(name) as string).trim() : ""; } catch { continue; }
      if (last && !KIND_OF.has(role) && text) { if (!last.item.name.startsWith("field:")) last.item.shows ??= text; continue; }
      // A closed part that can fold open: all it shows is the line that opens it.
      const folded = role === "group" && !words && text;
      if (folded) words = text;
      const area = folded ? undefined : AREA_OF.get(role), kind = folded ? "button" : KIND_OF.get(role) ?? (role === "heading" || ["text", "paragraph", "strong", "emphasis"].includes(role) ? "text" : undefined);
      if (area && words) open.push({ depth, area: `${area}:${words}` });
      if (kind === "text" && !words && text && text.length <= 40) plain.add(`text:${words = text}`);
      if (!kind || !words) continue;
      if (role === "heading") plain.add(`text:${words}`);
      const where = open[open.length - 1]?.area ?? "", group = groups.get(where) ?? new Map<string, Name>(), key = `${kind}:${words}`;
      const item = group.get(key) ?? { name: key, count: 0 };
      item.count++;
      if (text && text !== words && kind !== "text" && kind !== "field") item.shows ??= text;
      groups.set(where, group.set(key, item));
      last = kind === "text" ? undefined : { depth, item };
    }
    // Two neighbours can be read as one line, and then nothing on the screen has those words.
    const missing = (await Promise.all([...plain].map(async name => await this.page.getByText(name.slice(5), { exact: true }).count() ? [] : [name]))).flat();
    for (const items of groups.values()) for (const name of missing) items.delete(name);
    const all = [...groups.values()].flatMap(items => [...items.values()]), taken = new Map<string, number>();
    for (const { name, shows } of all) for (const key of new Set([name, shows && !name.startsWith("field:") && `${name.slice(0, name.indexOf(":"))}:${shows}`])) if (key) taken.set(key, (taken.get(key) ?? 0) + 1);
    await Promise.all(all.map(async item => {
      const [kind, words] = split(item.name) as readonly [TargetKind, string];
      if (item.shows && kind === "field") return;
      if (item.shows) {
        const read = `${kind}:${item.shows}`;
        if (/\p{L}{2}/u.test(item.shows) && item.count === 1 && taken.get(read) === 1) { item.name = read; delete item.shows; }
      } else if (kind === "button" || kind === "link" || kind === "tab") {
        item.icon = await this.roles(this.page, ROLES[kind], words).first().evaluate(element => {
          // Words for screen readers are there too, in a box of one point.
          const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
          for (let node = walk.nextNode(); node; node = walk.nextNode()) {
            const box = node.parentElement!.getBoundingClientRect();
            if (node.textContent!.trim() && box.width > 2 && box.height > 2) return false;
          }
          return element.getBoundingClientRect().width > 2;
        }, undefined, { timeout: 500 }).catch(() => false) || undefined;
      }
    }));
    const shown = [...groups].filter(([, names]) => names.size), names = [...new Set(shown.flatMap(([, items]) => [...items.values()].map(item => item.name)))];
    return {
      groups: shown.map(([area, items]) => ({ area, names: [...items.values()] })), areas: shown.map(([area]) => area).filter(Boolean),
      // Words that cannot be pressed come last, because a long list is cut.
      names: [...names.filter(name => !name.startsWith("text:")), ...names.filter(name => name.startsWith("text:"))],
    };
  }

  /** The screen, or one part of it, as plain HTML with its own small styles. */
  async copy(letter: string, base: string, part?: string): Promise<{ copy: CopiedScreen; shot: Buffer; pictures: { bytes: Buffer; width: number; height: number }[]; warnings: string[] }> {
    const area = await this.area(part), root = part === undefined ? this.page.locator("body") : area as Locator;
    if (part !== undefined) await this.show(root);
    await this.still();
    const shot = await (part === undefined ? this.photo() : root.screenshot({ animations: "disabled", caret: "hide" })), copy = await root.evaluate(copyScreen, { letter, base });
    const pictures = await Promise.all(copy.pictures.map(async ({ src, width, height }) => {
      // The page itself can read what only it knows; everything else is asked for like the browser did.
      const bytes = /^(data|blob):/.test(src) ? Buffer.from(await this.page.evaluate(async src => [...new Uint8Array(await (await fetch(src)).arrayBuffer())], src)) : await this.context.request.get(src).then(answer => answer.body());
      return { bytes, width: Math.max(1, width), height: Math.max(1, height) };
    }));
    return { copy, shot, pictures, warnings: await this.warnings() };
  }
  /** Draws other HTML on a screen of the same kind. */
  async redraw(html: string, viewport: { width: number; height: number }) {
    const page = await this.context.newPage();
    try {
      await page.setViewportSize(viewport);
      await page.setContent(html);
      await page.evaluate(async () => {
        const behind = [...document.querySelectorAll("style")].flatMap(style => [...style.textContent!.matchAll(/url\("?([^")]+)"?\)/g)].map(match => Object.assign(new Image(), { src: match[1] })));
        await Promise.all([...document.images, ...behind].map(image => image.decode().catch(() => {})));
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      });
      return await page.screenshot({ animations: "disabled", caret: "hide" });
    } finally { await page.close(); }
  }

  settle() { return this.still(); }
  /** A picture of where it stopped. */
  stopped() { return this.photo(); }
}
