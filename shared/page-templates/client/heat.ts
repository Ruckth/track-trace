/** The table of a Check: which moment shows, and one problem at a time on the stage. Every word is already in the page. */
import { calm, choose, find, findAll, make, onResize, partSetups, wordsOf, type Box } from "./core";
import { createStage } from "./stage";

type Look = { p: string; s: Box };
type Looks = { b: Look; a?: Look };

partSetups.heat = part => {
  const rows = findAll(part, ".all tbody tr"), cells = findAll(part, ".ht button"), see = find(part, ".see"), stage = createStage(find(see, ".stage"));
  const siblings = find(see, ".sib"), what = find(see, ".what"), flip = find(see, ".flip"), count = find(see, ".cnt"), when = find(part, ".when");
  const [back, next] = findAll<HTMLButtonElement>(see, ".ctl button");
  /** Nothing is fixed yet: one moment, and nothing to switch. */
  const twoMoments = !!flip;
  let at = 0, later = false, width = 0;

  const looks = (row: HTMLElement) => JSON.parse((document.documentElement.lang === "en" && row.dataset.viewsEn) || row.dataset.views!) as Looks;
  const copy = (row: HTMLElement, name: string, className: string) => make("p", className, ...[...find(row, name).childNodes].map(node => node.cloneNode(true)));

  function look() {
    if (!width) return;
    const row = rows[at], { b, a } = looks(row), now = later && a || b;
    stage.root.classList.toggle("good", later && row.dataset.status === "fixed");
    stage.show(now.p, { act: "look", quiet: true, spot: now.s, say: wordsOf(find(row, later ? ".now" : ".name")).trim() });
    // The other moment is one press away.
    const other = later ? b : a;
    if (other) stage.load(other.p);
  }

  /** Problems in the same cell stand next to each other as buttons. */
  function describeCell() {
    const same = rows.filter(row => row.dataset.cell === rows[at].dataset.cell);
    siblings.hidden = same.length < 2;
    if (siblings.dataset.cell !== rows[at].dataset.cell) {
      siblings.dataset.cell = rows[at].dataset.cell;
      siblings.replaceChildren(...same.map(row => {
        const button = make("button", "", ...[...find(row, ".name").childNodes].map(node => node.cloneNode(true)));
        button.setAttribute("type", "button");
        button.addEventListener("click", () => pick(rows.indexOf(row)));
        return button;
      }));
    }
    findAll(siblings, "button").forEach((button, index) => button.setAttribute("aria-pressed", String(same[index] === rows[at])));
  }

  function draw() {
    const row = rows[at], level = find(row, ".level").cloneNode(true) as HTMLElement, status = find(row, ".now");
    level.classList.add(row.dataset.level!);
    const state = make("p", "lvl", level, (later || !twoMoments) && status.cloneNode(true));
    what.replaceChildren(copy(row, ".at", "n"), copy(row, ".name", "do"), state, copy(row, later ? ".fixing" : ".problem", "text"), ...twoMoments ? [] : [copy(row, ".fixing", "text plan")]);
    describeCell();
    if (twoMoments) flip.className = `go flip ${later ? "quiet back" : row.dataset.status === "planned" ? "plan" : "fix"}`;
    count.textContent = `${at + 1}/${rows.length}`;
    back.disabled = at === 0;
    next.disabled = at === rows.length - 1;
    for (const cell of cells) cell.setAttribute("aria-pressed", String(rows[Number(cell.dataset.found)].dataset.cell === row.dataset.cell));
    look();
  }
  const pick = (to: number) => { at = to; draw(); };
  const show = (after: boolean) => {
    later = after;
    part.classList.toggle("later", after);
    choose(when, find(when, `button:nth-child(${after ? 2 : 1})`));
    draw();
  };

  for (const cell of cells) cell.addEventListener("click", () => {
    pick(Number(later ? cell.dataset.left : cell.dataset.found));
    // On a phone the picture is below the table.
    if (see.getBoundingClientRect().top > innerHeight - 160) see.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "nearest" });
  });
  if (twoMoments) {
    findAll(when, "button").forEach((button, index) => button.addEventListener("click", () => show(index === 1)));
    flip.addEventListener("click", () => show(!later));
  }
  back.addEventListener("click", () => pick(at - 1));
  next.addEventListener("click", () => pick(at + 1));
  addEventListener("language", draw);
  onResize(stage.root, () => {
    const now = stage.root.clientWidth;
    if (!now || now === width) return;
    width = now;
    look();
  });
  draw();
};
