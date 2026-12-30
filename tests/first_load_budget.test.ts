import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { gzipSync } from "node:zlib";
import { build, type Metafile } from "esbuild";
import { emptyTable, languageFile } from "../scripts/text-files";

// What each screen must download before it can show anything, in gzip bytes.
// esbuild stands in for the production build here: it follows the same static
// and lazy imports in under a second, but its totals differ from Vite's.
// Raise a budget only for code the first screen really needs; otherwise load it lazily.
// Node's gzip differs between machines: CI (x64) gets up to 270 B more than a Mac for the same code, so a pass here with less room than that can fail there.
// Holds the answers a customer saw last (src/lib/last-seen.ts), so coming back does not wait for the server.
// Icons of the camera count here (+0.3 KB), because this build puts every icon in one file. Vite loads them with the camera.
// Staff open on Today, so the first script asks for it and for the server's sorted lists (+0.5 KB, and 0.3 KB of room).
// Staff open on Today, so it asks for that day’s groups before the workspace arrives (+0.45 KB, and 0.3 KB of room).
const FIRST_SCRIPT_BYTES = 114_050;
// Signing out removes unsent answers and replies (src/lib/kept-words.ts), so that much loads with sign-in.
// A member of staff who switches account on a customer invitation also ends notifications in this browser (+0.1 KB, and 0.3 KB of room).
// The Thai of the whole app is one file that loads with sign-in, so Today and ticking several add here (+0.45 KB, and 0.3 KB of room).
const SIGN_IN_BYTES = 244_300;
// Its rows ask for what they open before the tap (adapters/open-early.ts) and fold fixed issues with Disclosure.
// It also chooses between the list and a monthly report, which loads on its own.
// Messages that were on their way before a reload go on from here, and signing out asks about unsent words (+0.3 KB).
// The form for something new loads after the list, for customers and staff.
// A row in "Your turn" says what the team asked, or that an update is needed (+0.2 KB).
// Back returns to the rows that were on the screen (+0.1 KB), and Guides stand in its menu (+0.1 KB).
// The line for news at the top of the list, which loads with the news itself (+40 B, and room for CI).
// Small customer changes of several branches added up (+0.1 KB, and 0.3 KB of room).
// A row says whose answer a price waits for, in the reader's own language (+0.1 KB, and 0.3 KB of room).
const CUSTOMER_WORKSPACE_BYTES = 75_550;
// Signing out ends notifications in this browser, and a loaded workspace says who is at it (+0.25 KB, and 0.3 KB of room).
// News and versions in the Project menu, and the version picked with a close (+0.3 KB; Ready answers beside it needed none).
// The views now start with Today, the server sorts and filters the lists, and the customer fixes came in (+0.3 KB, and room for CI).
// Problems and Requests in the staff list: the filter by kind and why work cannot start yet, on top of Today (+0.4 KB, and 0.3 KB of room).
// And the small mark of a shared problem on each row, with the cached read behind it (+0.45 KB, and 0.3 KB of room).
// A Request's close goes through the workspace's resolve, and ticks follow the list (+0.3 KB, and 0.3 KB of room).
const STAFF_WORKSPACE_BYTES = 107_800;
// What a customer's first issue adds to the list: the chat and everything around it.
// The two sides, days, folding, links, progress lines and sliding are part of the first thing it shows (+2.7 KB).
// The photo button fetches the code for photos when it is pressed (+0.2 KB).
// A name from LINE has a row of its own above the message, which says Team for our own people (+0.3 KB).
// Words of a colleague or of somebody who left read "somebody else", never "you" (+0.1 KB).
// A price question with its yes and no, an answer that says who decides, and the word for a closed issue
// (+0.2 KB on GitHub, which measures 59.8 KB).
// The question line also shows whose answer it waits for (+0.1 KB).
// The staff tools of the reply form have a file of their own, which customers never load (-12.3 KB, and 0.4 KB of room).
const OPEN_ISSUE_BYTES = 48_400;

const root = path.resolve(import.meta.dirname, "..");
const files = new Map<string, Uint8Array>();
let outputs: Metafile["outputs"];

/** Every file loaded with `entry`, following static imports only. */
function firstLoad(entry: string, seen = new Set<string>()) {
  const start = Object.keys(outputs).find(name => outputs[name].entryPoint === entry);
  assert.ok(start, `${entry} is not a separate chunk`);
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const item of outputs[name].imports) if (item.kind === "import-statement" && !item.external) visit(item.path);
  };
  visit(start);
  return seen;
}
const gzipBytes = (names: Iterable<string>) => [...names].reduce((sum, name) => sum + gzipSync(files.get(path.resolve(root, name))!).length, 0);
const sources = (names: Iterable<string>) => [...names].flatMap(name => Object.keys(outputs[name].inputs));

test("the first load of each screen stays within its budget", async () => {
  const result = await build({
    absWorkingDir: root, entryPoints: ["src/main.tsx"], outdir: "first-load", write: false, metafile: true,
    bundle: true, splitting: true, format: "esm", minify: true, charset: "utf8", jsx: "automatic", target: "es2022", logLevel: "error",
    alias: { "@": "./src", "@convex": "./convex" }, loader: { ".webp": "file", ".css": "empty" },
    // The build serves the shared text as one file per language.
    plugins: [{ name: "text-files", setup: ({ onLoad }) => onLoad({ filter: /-copy\.ts$/ }, ({ path: file }) => { const contents = emptyTable(file); return contents ? { contents } : undefined; }) }],
    define: { "import.meta.env": JSON.stringify({ PROD: true, DEV: false, MODE: "production", VITE_CONVEX_URL: "https://example.invalid" }), "process.env.NODE_ENV": '"production"' },
  });
  outputs = result.metafile.outputs;
  for (const file of result.outputFiles) files.set(file.path, file.contents);

  const first = firstLoad("src/main.tsx");
  const main = firstLoad("src/app/app.tsx", new Set(first));
  const customer = firstLoad("src/app/customer-entry.tsx");
  const staff = firstLoad("src/app/staff-entry.tsx");
  const issue = firstLoad("src/features/tickets/chat/customer-issue.tsx");
  const ticket = firstLoad("src/features/tickets/ticket-detail-content.tsx");
  // Thai is the larger of the two.
  const thai = gzipSync(languageFile("th")).length;
  const added = (names: Set<string>) => gzipBytes([...names].filter(name => !main.has(name)));
  for (const [screen, bytes, budget] of [
    ["first script", gzipBytes(first), FIRST_SCRIPT_BYTES],
    ["sign-in", gzipBytes(main) + thai, SIGN_IN_BYTES],
    ["customer workspace", added(customer), CUSTOMER_WORKSPACE_BYTES],
    ["staff workspace", added(staff), STAFF_WORKSPACE_BYTES],
    ["open issue", added(new Set([...issue].filter(name => !customer.has(name)))), OPEN_ISSUE_BYTES],
  ] as const) assert.ok(bytes <= budget, `${screen} downloads ${bytes} B gzip, over its ${budget} B budget`);

  // Named, because a small slip here hides inside the headroom above.
  const never = (names: Set<string>, screen: string, patterns: RegExp[]) => {
    for (const pattern of patterns) assert.deepEqual(sources(names).filter(source => pattern.test(source)), [], `${screen} loads ${pattern}`);
  };
  const onOpen = [/ticket-detail-content/, /answer-view/, /ticket-conversation/, /ticket-reply-form/, /src\/features\/tickets\/chat\//, /node_modules\/image-size\//];
  const later = [/ticket-composer\.tsx/];
  // Image sizes are read in the upload worker; opening a Ticket only needs the limit.
  never(ticket, "Ticket detail", [/node_modules\/image-size\//]);
  // The photos, history and notes of an issue wait until somebody opens its details.
  never(issue, "open issue", [/node_modules\/image-size\//, /issue-details/, /ticket-detail-content/, /ticket-conversation/, /media-viewer/, /@dnd-kit/]);
  // It runs before everything else, so the words, the router and the shared controls wait for the app.
  never(first, "first script", [/src\/lib\/i18n/, /-copy\.ts$(?<!start-copy\.ts)/, /src\/components\/(?!ui\/spinner-class)/, /src\/features\/.*\.tsx$/, /@tanstack/, /@base-ui/, /tailwind-merge/, /node_modules\/sonner\//]);
  never(main, "sign-in", [/node_modules\/zod\//, /customer-portal/, /staff-workspace/]);
  never(customer, "customer workspace", [...onOpen, ...later, /list-width-line/, /staff-workspace/, /staff-board/, /project-dialogs/, /staff-asks/, /ticket-assignment/, /@dnd-kit/,
    /staff-copy/, /staff-question-copy/, /routing-copy/, /step-copy/, /explorer-copy/, /line-copy/, /shop-copy/, /shop-view/, /reward-copy/]);
  never(staff, "staff workspace", [...onOpen, ...later, /customer-portal/, /staff-board/, /@dnd-kit/, /line-copy/, /shop-copy/, /store-view/, /shop-page/]);
});
