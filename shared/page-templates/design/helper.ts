/**
 * Put in front of every design file. The design draws its whole screen each time;
 * this code changes only what is different, plays the actions of a person and
 * talks to the page. A design gets `state`, `share`, `put`, `show`, `svg`, `bar`, `device`,
 * `language` and `still`; everything else in here stays private.
 */
type State = Record<string, unknown>;
type Config = { device: "phone" | "computer"; still: boolean; language: string; start: State; answers: Record<string, string>; on: Record<string, string> };
/** Written by the page, in the same function. */
declare const page: Config;
/** Written by the design. Both are optional when it has one template per screen. */
declare const ACT: Record<string, (value?: string) => void> | undefined;
declare const START: State | undefined;
declare function draw(): void;

const { device, still, language } = page, root = document.documentElement, mouse = device === "computer";
const state: State = { answers: page.answers }, seenValues: Record<string, string> = {};
const calm = still || matchMedia("(prefers-reduced-motion:reduce)").matches;
if (still) root.classList.add("still");
let first: State = {}, todo: string[] = [], turn = 0, jump = 0, running = false, finger: HTMLElement | undefined, x = 0, y = 0;

const tell = (message: object) => parent.postMessage(message, "*");
const all = <T extends Element = HTMLElement>(selector: string) => [...document.querySelectorAll<T>(selector)];
const wait = (ms: number) => new Promise<void>(done => setTimeout(done, ms));
const named = (name: string) => all(`[data-a="${CSS.escape(name)}"]`).find(element => element.getClientRects().length && getComputedStyle(element).visibility !== "hidden" && !element.closest("[inert]"));

/** The next button has a quiet ring, so a person knows where to press. */
function mark() {
  for (const element of all(".next")) element.classList.remove("next");
  if (!still && !running && todo[0]) named(todo[0])?.classList.add("next");
}
/** What changed glows once: every `data-k` whose text is new. */
function glow() {
  for (const element of all("[data-k]")) {
    const key = element.dataset.k!, value = element.textContent ?? "", old = seenValues[key];
    seenValues[key] = value;
    if (still || old === undefined || old === value || !value) continue;
    element.classList.remove("glow");
    void element.offsetWidth;
    element.classList.add("glow");
  }
}

/** The same thing as before, unless `data-s` says it is a new one. */
const same = (a: Node, b: Node) => a.nodeName === b.nodeName && (!(a instanceof HTMLElement) || a.dataset.s === (b as HTMLElement).dataset.s);
function morph(now: Node, next: Node) {
  if (!(now instanceof Element) || !(next instanceof Element)) {
    if (now.nodeValue !== next.nodeValue) now.nodeValue = next.nodeValue;
    return;
  }
  for (const { name } of [...now.attributes]) if (!next.hasAttribute(name)) now.removeAttribute(name);
  for (const { name, value } of next.attributes) if (now.getAttribute(name) !== value) now.setAttribute(name, value);
  if (now instanceof HTMLInputElement) {
    const value = next.getAttribute("value") ?? "";
    if (now.value !== value) now.value = value;
  }
  const old = [...now.childNodes], fresh = [...next.childNodes];
  fresh.forEach((child, index) => {
    const before = old[index];
    if (!before) now.append(child); else if (same(before, child)) morph(before, child); else before.replaceWith(child);
  });
  for (const rest of old.slice(fresh.length)) rest.remove();
}
/** A design writes its whole screen every time. Only what is different is touched, so knobs slide and a field keeps its text. */
function put(html: string) {
  const template = document.createElement("template");
  template.innerHTML = `<div id="app">${html}</div>`;
  morph(document.getElementById("app")!, template.content.firstChild!);
}
/**
 * The template of the screen, or the one with this name, after `change` did what it
 * wants with it. The other device keeps what it showed. Without a draw() of its own a
 * design does only this.
 */
let shown = false;
function show(name?: string, change?: (screen: HTMLElement) => void) {
  const templates = all<HTMLTemplateElement>("template[data-screen]"), mine = templates.filter(item => (page.on[item.dataset.screen!] ?? "phone") === device);
  const screen = name ? templates.find(item => item.dataset.screen === name) : mine.find(item => item.dataset.screen === state.at) ?? (shown ? undefined : mine[0]);
  if (!screen) return;
  shown = true;
  const copy = document.createElement("div");
  copy.innerHTML = screen.innerHTML;
  change?.(copy);
  // The app's own bar stands under the clock. What is fixed in the app stays inside this part.
  put(`${mouse ? "" : bar()}<div data-s="${screen.dataset.screen}" style="height:calc(100% - ${mouse ? 0 : 42}px);transform:translateZ(0);overflow:hidden"><div style="height:100%;overflow:auto">${copy.innerHTML}</div></div>`);
  const top = document.querySelector("[data-s]>div")!.firstElementChild;
  if (top) { const { backgroundColor, color } = getComputedStyle(top); document.body.style.background = backgroundColor; document.body.style.color = color; }
}
function paint() {
  if (typeof draw === "function") draw(); else show();
  glow();
}
function share(change: State) {
  Object.assign(state, change);
  paint();
  mark();
  const { answers: _answers, ...now } = state;
  tell({ state: now });
}

const svg = (path: string, size = 24, line = 2) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${line}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path}"/></svg>`;
/** The clock and battery at the top of a phone. */
const bar = (colour = "inherit") => `<div class="sb" style="color:${colour}" aria-hidden="true"><span>9:41</span><svg width="46" height="13" viewBox="0 0 46 13" fill="currentColor"><rect y="8" width="3" height="5" rx="1"/><rect x="4.5" y="5.5" width="3" height="7.5" rx="1"/><rect x="9" y="3" width="3" height="10" rx="1"/><rect x="13.5" width="3" height="13" rx="1"/><rect x="23.6" y="1.6" width="18" height="10" rx="3" fill="none" stroke="currentColor" stroke-width="1.2"/><rect x="25.5" y="3.5" width="13" height="6.2" rx="1.5"/><rect x="43" y="4.6" width="2" height="4" rx="1"/></svg></div>`;

/** The hand is outside #app, so a new drawing never removes it. */
function hand() {
  if (!finger) {
    finger = document.createElement("i");
    finger.className = mouse ? "fg mouse" : "fg";
    finger.setAttribute("aria-hidden", "true");
    document.body.append(finger);
    x = innerWidth * 0.55; y = innerHeight * 0.7;
    glide(0);
  }
  return finger;
}
function glide(ms: number) {
  const { style } = finger!;
  style.transitionDuration = `${ms}ms,.2s`;
  style.transform = `translate(${x}px,${y}px)`;
  void finger!.offsetWidth;
}
/** On the middle of a small thing, and to the right on a wide one, so the words stay readable. */
function aimAt(element: Element) {
  const box = element.getBoundingClientRect();
  x = box.left + box.width * (box.width > 170 ? 0.82 : 0.5);
  y = box.top + box.height / 2;
}

const TYPED = "textarea,input:not([type=checkbox],[type=radio],[type=button],[type=submit],[type=file])";
/** The kind of motion comes from the thing itself, so nobody can choose a wrong one. */
const kindOf = (element: Element) => element.matches(TYPED) ? "type"
  : element.matches("[role=switch],[role=checkbox],[role=radio],[role=tab],[aria-pressed],[data-copy],input") ? "pick" : "tap";

/** Something outside the view: the finger pushes the page up. On a computer the page just scrolls. */
async function reach(element: Element, me: number) {
  for (let area = element.parentElement; area; area = area.parentElement) {
    if (area.scrollHeight <= area.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(area).overflowY)) continue;
    const view = area.getBoundingClientRect(), box = element.getBoundingClientRect();
    if (box.top >= view.top && box.bottom <= view.bottom) continue;
    const from = area.scrollTop, by = Math.max(-from, Math.min(area.scrollHeight - area.clientHeight - from, box.top - view.top - (view.height - box.height) * 0.6));
    if (calm) { area.scrollTop = from + by; continue; }
    if (!mouse) {
      const { classList } = hand();
      x = view.left + view.width * 0.62;
      y = view.top + view.height * (by > 0 ? 0.78 : 0.25);
      glide(0);
      classList.add("on");
      await wait(220);
      if (me !== turn) return;
      classList.add("dn", "drag");
      y -= Math.min(Math.abs(by), view.height * 0.5) * Math.sign(by);
      glide(620);
    }
    const started = performance.now(), scroller = area;
    await new Promise<void>(done => {
      const step = (now: number) => {
        const part = Math.min(1, (now - started) / 640);
        if (me !== turn) return done();
        scroller.scrollTop = from + by * (1 - (1 - part) ** 3);
        if (part < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
    finger?.classList.remove("dn", "drag", "on");
    await wait(260);
  }
}

/** Letter by letter, so a Thai mark stays on its letter. */
function letters(text: string) {
  const { Segmenter } = Intl as unknown as { Segmenter?: new (language: string) => { segment(text: string): Iterable<{ segment: string }> } };
  return Segmenter ? [...new Segmenter("th").segment(text)].map(item => item.segment) : text.match(/\P{M}\p{M}*/gu) ?? [];
}
const typed = (field: HTMLInputElement) => field.dispatchEvent(new Event("input", { bubbles: true }));
/** The real field changes, but it never takes the keyboard away from the page. */
async function type(field: HTMLInputElement, me: number) {
  const style = getComputedStyle(field), pen = document.createElement("canvas").getContext("2d")!, caret = document.createElement("i");
  pen.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  caret.className = "caret";
  caret.setAttribute("aria-hidden", "true");
  document.body.append(caret);
  field.classList.add("typing");
  const follow = () => {
    const box = field.getBoundingClientRect(), high = parseFloat(style.fontSize) * 1.25;
    caret.style.cssText = `height:${high}px;transform:translate(${Math.min(box.right - 4, box.left + parseFloat(style.paddingLeft) + pen.measureText(field.value).width + 1)}px,${field.localName === "textarea" ? box.top + parseFloat(style.paddingTop) : box.top + (box.height - high) / 2}px)`;
  };
  field.value = "";
  follow();
  await wait(320);
  for (const letter of letters(field.dataset.fill ?? "")) {
    if (me !== turn) break;
    field.value += letter;
    follow();
    typed(field);
    field.classList.add("typing");
    await wait(85 + Math.random() * 70);
  }
  if (me === turn) await wait(350);
  caret.remove();
  field.classList.remove("typing");
}

const act = (name: string, value?: string) => { if (typeof ACT === "object") ACT[name]?.(value); };
async function perform(name: string, me: number) {
  const element = named(name);
  for (const old of all(".next")) old.classList.remove("next");
  if (!element) {
    // The page goes on by itself; the command that checks a design refuses it.
    tell({ lost: name, there: all("[data-a]").filter(item => item.getClientRects().length).map(item => item.dataset.a) });
    todo.shift();
    return;
  }
  await reach(element, me);
  // Wait until it stands still.
  for (let tries = 0, last = ""; tries < 12; tries++) {
    const box = element.getBoundingClientRect(), now = `${box.left},${box.top}`;
    if (now === last) break;
    last = now;
    await wait(60);
  }
  if (me !== turn) return;
  const spot = element.getBoundingClientRect(), middle = [spot.left + spot.width / 2, spot.top + spot.height / 2];
  if (middle[0] < 0 || middle[1] < 0 || middle[0] > innerWidth || middle[1] > innerHeight) tell({ outside: name });
  const kind = kindOf(element);
  if (kind === "type") {
    const field = element as HTMLInputElement;
    finger?.classList.remove("on");
    if (calm) { field.value = field.dataset.fill ?? ""; typed(field); await wait(300); } else await type(field, me);
    if (me === turn) todo.shift();
    return;
  }
  if (calm) {
    element.classList.add("press");
    await wait(220);
    element.classList.remove("press");
    if (me === turn) element.click();
    return wait(200);
  }
  const { classList } = hand(), far = mouse || kind === "tap";
  aimAt(element);
  if (far && !mouse && !classList.contains("on")) {
    const toX = x, toY = y;
    y = Math.min(innerHeight - 30, y + 120);
    glide(0);
    x = toX; y = toY;
  }
  classList.toggle("tiny", kind === "pick");
  glide(far ? 600 : 0);
  classList.add("on");
  await wait(far ? 660 : 160);
  if (me !== turn) return;
  classList.add("dn");
  element.classList.add("press");
  await wait(kind === "pick" ? 110 : 190);
  classList.remove("dn");
  element.classList.remove("press");
  if (me === turn) element.click();
  if (!mouse) setTimeout(() => { if (me === turn) classList.remove("on"); }, kind === "pick" ? 90 : 240);
  await wait(kind === "pick" ? 750 : 420);
}
async function play() {
  const me = ++turn;
  running = true;
  while (todo.length && me === turn) await perform(todo[0], me);
  if (me !== turn) return;
  running = false;
  finger?.classList.remove("on");
  tell({ end: 1 });
}
function stop() {
  turn++;
  running = false;
  finger?.classList.remove("on", "dn", "drag");
  for (const caret of all(".caret")) caret.remove();
  for (const field of all(".typing")) field.classList.remove("typing");
}

addEventListener("message", event => {
  if (event.source !== parent) return;
  const message = (event.data ?? {}) as { stop?: unknown; go?: unknown; state?: State; answers?: Record<string, string>; todo?: string[] };
  if (message.stop) { stop(); mark(); return; }
  if (message.go) { void play(); return; }
  if (message.state) {
    stop();
    jump++;
    // Every step starts from what the design started with, so an earlier try leaves nothing behind.
    for (const key of Object.keys(state)) if (key !== "answers") delete state[key];
    Object.assign(state, first, message.state);
  }
  if (message.answers) state.answers = message.answers;
  if (message.todo) { stop(); todo = [...message.todo]; }
  if (message.state || message.answers) paint();
  mark();
});
// A real touch stops the player. Only real ones count, so the hand never stops itself.
for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, event => { if (event.isTrusted && !still) { stop(); tell({ touch: 1 }); } }, true);

const did = (name: string) => { const at = todo.indexOf(name); if (at >= 0) todo.splice(0, at + 1); };
const parts = (element: HTMLElement) => { const name = element.dataset.a!, at = name.indexOf(":"); return at < 0 ? [name] as const : [name.slice(0, at), name.slice(at + 1)] as const; };
/** Without an action of its own a control does what such a control does. */
function press(element: HTMLElement, last: boolean) {
  const [name, value] = parts(element);
  if (element.dataset.go) { share({ at: element.dataset.go }); return; }
  if (typeof ACT === "object" && ACT[name]) { act(name, value); return; }
  for (const key of ["aria-checked", "aria-pressed", "aria-selected"]) if (element.hasAttribute(key)) {
    const alone = element.matches("[role=switch],[role=checkbox]");
    if (!alone) for (const other of element.parentElement!.querySelectorAll(`[${key}]`)) other.setAttribute(key, "false");
    element.setAttribute(key, String(!alone || element.getAttribute(key) !== "true"));
  }
  // Screens from the app: the last press of a step leads to the next one.
  if (shown && last && !todo.length) tell({ next: 1 });
}
addEventListener("input", event => {
  const field = (event.target as Element).closest<HTMLInputElement>("[data-a]");
  if (!field) return;
  const tick = field.type === "checkbox" || field.type === "radio";
  if (event.isTrusted && (tick || field.value.length >= (field.dataset.fill ?? "").length)) did(field.dataset.a!);
  act(parts(field)[0], tick ? String(field.checked) : field.value);
});
addEventListener("click", event => {
  if (still) return;
  const element = (event.target as Element).closest<HTMLElement>("[data-a]");
  if (!element) {
    // A press in a wrong place: the right one says "here".
    const next = todo[0] ? named(todo[0]) : undefined;
    if (next && event.isTrusted) { next.classList.remove("ask"); void next.offsetWidth; next.classList.add("ask"); }
    return;
  }
  if (element.matches("input,textarea") || element.getAttribute("aria-busy") || (element as HTMLButtonElement).disabled) return;
  const last = todo.includes(element.dataset.a!);
  did(element.dataset.a!);
  if (!element.dataset.busy || calm) { press(element, last); return; }
  const words = element.innerHTML, me = jump;
  element.style.minWidth = `${element.offsetWidth}px`;
  element.setAttribute("aria-busy", "true");
  element.textContent = element.dataset.busy;
  setTimeout(() => {
    element.innerHTML = words;
    element.removeAttribute("aria-busy");
    element.style.minWidth = "";
    // Only a jump to another step cancels it, never the touch itself.
    if (me === jump) press(element, last);
  }, 900);
});

Object.assign(window, { state, share, put, show, svg, bar, device, language, still,
  /** Called once, after the design's own script. */
  begin() {
    first = typeof START === "object" ? { ...START } : {};
    Object.assign(state, first, page.start);
    paint();
    tell({ ready: 1 });
  } });
