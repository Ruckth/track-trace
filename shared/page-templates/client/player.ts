/** The step player. The steps are already in the page as a list; the player reads them from there. */
import { calm, choose, find, findAll, isTall, limit, mayStart, onResize, onView, partSetups, pictureData, startPlace, tellApp, wordsOf, type Box } from "./core";
import { createStage, type Shown } from "./stage";

type MoveData = { p: string; s: Box; a?: string; on?: Box; f?: Box; paper?: string; was?: string };
type StepData = { item: HTMLElement; words: string; section: number; moves: { picture: string; shown: Shown; say?: HTMLElement }[] };

/** One action. The stage and the clock use the same time. */
const MOVE_MS = 2400;

partSetups.steps = part => {
  const player = find(part, ".play"), stills = findAll(part, ".stills");
  /** Pictures and places can be other ones in the English app. */
  const readSteps = (): StepData[] => findAll(part, ".stills>li").map(item => {
    const labels = findAll(item, ".says>span"), english = document.documentElement.lang === "en" ? item.dataset.movesEn : undefined;
    return {
      item, words: wordsOf(find(item, ".do")), section: Number(item.dataset.section),
      moves: (JSON.parse(english ?? item.dataset.moves!) as MoveData[]).map(({ p, s, a, on, f, paper, was }, index) => ({
        picture: p, say: labels[index], shown: { act: a ?? "look", spot: s, on, from: f, paper, was },
      })),
    };
  });
  let steps = readSteps();
  const loaded = new Set<string>();
  const stage = createStage(find(player, ".stage"), name => { loaded.add(name); cropThumbs(); }), caption = find(player, ".cap"), strip = find(player, ".thumbs");
  const bars = findAll(player, ".tl i"), thumbs = findAll<HTMLButtonElement>(player, ".th");
  const [back, playButton, next] = findAll<HTMLButtonElement>(player, ".ctl button");
  let at = limit(Number(startPlace.get("step")) - 1 || 0, 0, steps.length - 1), move = 0, playing = false, started = false, timer = 0, width = 0;

  const label = () => {
    player.classList.toggle("playing", playing);
    const [play, pause] = findAll(playButton, ":scope>span");
    play.hidden = playing;
    pause.hidden = !playing;
  };
  const stop = () => { playing = false; label(); };
  /** Reading time follows the length of the text. */
  const readingTime = (step: StepData) => limit(1500 + 55 * step.words.length - MOVE_MS * (step.moves.length - 1), 2700, 6000);

  function draw(quiet = false, cold = false) {
    const step = steps[at], { picture, shown, say } = step.moves[move];
    stage.show(picture, {
      ...shown, cold, quiet, say: say && wordsOf(say),
      later: step.moves.slice(move + 1).filter(item => item.picture === picture).map(item => item.shown),
    });
    // At most two pictures load ahead.
    [...new Set(steps.slice(at, at + 3).flatMap(item => item.moves.map(one => one.picture)))].filter(name => name !== picture).slice(0, 2).forEach(stage.load);
  }

  function run() {
    draw();
    const step = steps[at];
    if (move < step.moves.length - 1) timer = window.setTimeout(() => { move++; run(); }, MOVE_MS);
    else if (playing) timer = window.setTimeout(() => { if (at < steps.length - 1) go(at + 1); else stop(); }, readingTime(step));
  }

  const describe = () => caption.replaceChildren(...findAll(steps[at].item, ".n,.do,.res,.note").map(element => element.cloneNode(true)));

  function go(to: number) {
    clearTimeout(timer);
    if (started) tellApp({ step: limit(to, 0, steps.length - 1) + 1, steps: steps.length });
    at = limit(to, 0, steps.length - 1);
    move = 0;
    const step = steps[at], picture = step.moves[0].picture;
    // A computer picture is shown whole first, so the reader knows where on the screen they are.
    const cold = stage.name() !== picture && !isTall(pictureData[picture]) && !calm();
    player.style.setProperty("--d", `${(step.moves.length - 1) * MOVE_MS / 1000 + readingTime(step) / 1000 + (cold ? 0.8 : 0)}s`);
    describe();
    bars.forEach((bar, index) => { bar.className = index < at ? "past" : index === at ? "now" : ""; });
    thumbs.forEach((thumb, index) => thumb.setAttribute("aria-current", String(index === at)));
    const thumb = thumbs[at];
    if (thumb && strip.scrollWidth > strip.clientWidth) {
      strip.scrollTo({ left: thumb.getBoundingClientRect().left - strip.getBoundingClientRect().left + strip.scrollLeft - strip.clientWidth / 2 + 35, behavior: calm() ? "auto" : "smooth" });
    }
    back.disabled = at === 0;
    next.disabled = at === steps.length - 1;
    if (!started) { draw(true, !isTall(pictureData[picture])); return; }
    if (cold) { draw(false, true); timer = window.setTimeout(run, 800); } else run();
  }

  /** Every way a reader takes over. */
  const hand = (to: number) => { started = true; stop(); go(to); };
  back.addEventListener("click", () => hand(at - 1));
  next.addEventListener("click", () => hand(at + 1));
  playButton.addEventListener("click", () => {
    started = true;
    if (playing) { clearTimeout(timer); stop(); return; }
    playing = true;
    label();
    go(at === steps.length - 1 ? 0 : at);
  });
  thumbs.forEach((thumb, index) => thumb.addEventListener("click", () => hand(index)));
  let swipeFrom: number | undefined;
  stage.root.addEventListener("pointerdown", event => { swipeFrom = event.clientX; });
  stage.root.addEventListener("pointerup", event => {
    const moved = swipeFrom === undefined ? 0 : event.clientX - swipeFrom;
    swipeFrom = undefined;
    if (Math.abs(moved) > 45) hand(at - Math.sign(moved));
  });
  // Safari does not focus a button that was pressed, so the keys also count when nothing has the focus.
  document.addEventListener("keydown", event => {
    if (player.hidden || event.target !== document.body && !player.contains(event.target as Node)) return;
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (step) { event.preventDefault(); hand(at + step); }
  });

  /** A small picture shows its own place once the picture is there; until then the number and the action. */
  function cropThumbs() {
    thumbs.forEach((thumb, index) => {
      thumb.classList.remove("has");
      thumb.style.background = "";
      const { picture: name, shown } = steps[index].moves[0], picture = pictureData[name], wide = thumb.clientWidth || 84;
      if (loaded.has(name)) {
        const k = limit(wide * 0.92 / (shown.spot[2] * picture.w / 100), wide / picture.w, Math.max(wide / picture.w, 0.45));
        const x = (shown.spot[0] + shown.spot[2] / 2) * picture.w / 100 * k, y = (shown.spot[1] + shown.spot[3] / 2) * picture.h / 100 * k;
        thumb.style.background = `url("${picture.src}") ${limit(wide / 2 - x, wide - picture.w * k, 0)}px ${limit(26 - y, 52 - picture.h * k, 0)}px/${picture.w * k}px no-repeat`;
        thumb.classList.add("has");
      }
    });
  }
  const [oneButton, allButton] = findAll<HTMLButtonElement>(part, ".mode button");
  const showAll = (all: boolean) => {
    if (all) { clearTimeout(timer); stop(); }
    choose(find(part, ".mode"), all ? allButton : oneButton);
    player.hidden = all;
    stills.forEach(list => { list.classList.toggle("shown", all); });
    findAll(part, ".sect").forEach(name => { name.classList.toggle("shown", all); });
  };
  oneButton?.addEventListener("click", () => showAll(false));
  allButton?.addEventListener("click", () => showAll(true));

  label();
  onResize(stage.root, () => {
    const now = stage.root.clientWidth;
    if (!now || now === width) return;
    const first = !width;
    width = now;
    cropThumbs();
    if (first) go(at); else draw(true);
  });
  // The first step moves by itself once, when most of it is on the screen.
  onView(stage.root, visible => {
    if (!visible && playing) { clearTimeout(timer); stop(); }
    if (!visible || started) return;
    started = true;
    if (mayStart()) go(at); else draw(true);
  });
  // Shortcuts and answers lead to a step. In the list of all steps the link itself does it.
  document.addEventListener("click", event => {
    const link = (event.target as Element).closest<HTMLElement>("a[data-step]");
    if (!link || player.hidden) return;
    event.preventDefault();
    // The keys go on from there too.
    player.tabIndex = -1;
    player.focus({ preventScroll: true });
    player.scrollIntoView({ behavior: calm() ? "auto" : "smooth", block: "start" });
    hand(Number(link.dataset.step) - 1);
  });
  addEventListener("language", () => {
    steps = readSteps();
    move = Math.min(move, steps[at].moves.length - 1);
    cropThumbs(); caption.replaceChildren(); if (started) { clearTimeout(timer); stop(); } describe(); draw(true, !started); });
};
