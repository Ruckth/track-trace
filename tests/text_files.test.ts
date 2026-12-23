import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { runInNewContext } from "node:vm";
import { emptyTable, headStart, languageFile } from "../scripts/text-files";
import { customerCopy } from "../src/lib/customer-copy";
import { resolveLanguage, translations } from "../src/lib/i18n";
import { fetchText, TEXT_FILES_ID } from "../src/lib/text-files";

test("each language file holds every shared word of that language and none of the other", () => {
  for (const language of ["en", "th"] as const) {
    assert.deepEqual(JSON.parse(languageFile(language)), { translations: translations[language], customerCopy: customerCopy[language] });
  }
  assert.doesNotMatch(languageFile("en"), new RegExp(translations.th.checkingSession));
});

test("only the two shared text files are emptied in the browser", () => {
  assert.equal(emptyTable("/repo/src/lib/shared-copy.ts"), "export const translations = {};");
  assert.equal(emptyTable("C:\\repo\\src\\lib\\customer-copy.ts"), "export const customerCopy = {};");
  assert.equal(emptyTable("/repo/src/lib/staff-copy.ts"), undefined);
});

test("the page asks for the same language the app opens in", () => {
  const code = headStart();
  const files = { en: "/assets/en.json", th: "/assets/th.json" };
  for (const stored of [null, "en", "th", "fr"]) for (const languages of [[], ["en-US"], ["th-TH", "en"], ["fr-FR", "en-GB"], ["fr-FR"]]) for (const blocked of [false, true]) {
    const links: Record<string, string>[] = [];
    runInNewContext(code, {
      window: { get localStorage() { if (blocked) throw new Error("SecurityError"); return { getItem: () => stored }; } },
      navigator: { languages },
      document: { getElementById: (id: string) => id === TEXT_FILES_ID ? { textContent: JSON.stringify(files) } : null, createElement: () => ({}), head: { append: (link: Record<string, string>) => links.push(link) } },
    });
    const expected = files[resolveLanguage(blocked ? null : stored, languages)];
    assert.deepEqual(links.map(link => ({ ...link })), [{ rel: "preload", as: "fetch", crossOrigin: "", href: expected }], `${stored} ${languages} ${blocked}`);
  }
});

const saved = { fetch: globalThis.fetch, document: globalThis.document };
afterEach(() => { Object.assign(globalThis, saved); });
function serve(...answers: (Response | Error)[]) {
  const asked: string[] = [];
  Object.assign(globalThis, {
    document: { getElementById: () => ({ textContent: '{"en":"/en.json","th":"/th.json"}' }) },
    fetch: async (url: string) => { asked.push(url); const answer = answers.shift() ?? new Error("offline"); if (answer instanceof Error) throw answer; return answer; },
  });
  return asked;
}

test("a text file that fails once is asked for again, and a second failure is reported", async () => {
  let asked = serve(new Error("offline"), Response.json({ translations: { language: "Language" } }));
  assert.equal((await fetchText("en")).translations.language, "Language");
  assert.deepEqual(asked, ["/en.json", "/en.json"]);
  asked = serve(new Response("gone", { status: 404 }), new Response("<!doctype html>"));
  await assert.rejects(fetchText("th"));
  assert.deepEqual(asked, ["/th.json", "/th.json"]);
  // Nothing remembers the failure: a later switch asks again.
  serve(Response.json({ translations: {} }));
  await fetchText("th");
});
