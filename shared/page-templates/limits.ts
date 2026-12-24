/** Every limit of a template page. Short on purpose: they stop a page from turning into a wall of text. */
export const TEMPLATE_LIMITS = {
  title: 80,
  summary: 140,
  heading: 60,
  /** A step: what to do, where, the extra line and the result. */
  stepDo: 90,
  stepMore: 100,
  stepWhere: 60,
  say: 24,
  alt: 100,
  status: 32,
  /** Checks, and what somebody still has to do. */
  line: 120,
  compareText: 60,
  numberLabel: 60,
  numberNote: 80,
  unit: 12,
  linkLabel: 60,
  url: 500,
  parts: 12,
  sections: 12,
  starts: 3,
  states: 10,
  helps: 12,
  /** A shortcut, a status, a question and its answer. */
  startLabel: 40,
  startMore: 60,
  stateName: 32,
  stateMeans: 90,
  ask: 80,
  answer: 160,
  /** What to do after a question, what nobody knows yet, and the name of a person. */
  helpSteps: 4,
  openAsk: 90,
  person: 24,
  sectionId: 30,
  /** What is left: tasks, their small parts, a message to send, and what a gate asks. */
  tasks: 20,
  gates: 3,
  taskTitle: 60,
  taskPeople: 3,
  taskDoneWhen: 100,
  taskSubs: 6,
  taskSub: 60,
  taskMessage: 400,
  gate: 40,
  gateAnswer: 100,
  steps: 100,
  /** More steps than this in one section is a warning, not an error. */
  sectionSteps: 12,
  moves: 4,
  statuses: 5,
  compares: 4,
  numbers: 8,
  checks: 20,
  needs: 8,
  links: 8,
  pictures: 110,
  /** A live design: its screens, what a person does on one, and what can happen. */
  designBytes: 64 * 1024,
  designScreens: 14,
  designRoutes: 6,
  designPath: 14,
  designDo: 6,
  designState: 12,
  screenName: 40,
  screenNote: 100,
  routeName: 30,
  /** The names of things: screens, questions, boxes. */
  id: 30,
  questions: 6,
  options: 6,
  prompt: 90,
  optionLabel: 40,
  optionHint: 60,
  mergeItems: 6,
  mergeRules: 4,
  mergeText: 40,
  lanes: 4,
  nodes: 8,
  flowRoutes: 4,
  flowPath: 16,
  nodeLabel: 24,
  stages: 6,
  stageTitle: 30,
  prices: 10,
  price: 10_000_000,
  payments: 4,
  chips: 12,
  techRows: 12,
  /** What is wrong: the table and one problem. */
  heatPlaces: 12,
  heatKinds: 6,
  heatItems: 60,
  heatName: 40,
  heatKind: 24,
  heatLabel: 24,
  heatText: 140,
  /** What the command presses before it looks. */
  taps: 6,
  /** A name on the screen, a typed value and an address in the app. */
  target: 160,
  value: 300,
  open: 400,
  /** The small image of one place before its action. */
  was: 8 * 1024,
  jsonBytes: 200 * 1024,
  /** The drawn page, packed and without its pictures. More is a warning: it opens slowly on a phone. */
  pageBytes: { guide: 30 * 1024, plan: 45 * 1024, result: 30 * 1024, check: 30 * 1024 },
} as const;

/** A picture on a template page keeps enough pixels to stay sharp when the page zooms in. */
export const TEMPLATE_PICTURE = {
  tall: { width: 1080, height: 2400 },
  wide: { width: 1920, height: 1200 },
  /** Share of colour values that may move more than the strict limit. */
  strayValues: 0.0001,
} as const;

/** Taller than this times its width is a phone picture: it gets a finger, a wide one the mouse arrow. */
export const TALL = 1.3;
