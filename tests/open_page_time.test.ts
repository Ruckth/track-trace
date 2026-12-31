/** Convex does not run a query again when time passes, so an open page goes on from the times in the answer. */
import assert from "node:assert/strict";
import test from "node:test";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { createElement as h, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { withExpiry } from "../src/components/use-invitation-link";
import { eligibleFor } from "../src/features/routing/ticket-assignment";
import { SameSent } from "../src/features/same/same-send";
import { LanguageProvider } from "../src/lib/i18n";

test("an invitation expires on an open page, and one the server called expired stays so", () => {
  const invites = [{ id: "a", expiresAt: 100, expired: false }, { id: "b", expiresAt: 200, expired: false }, { id: "c", expiresAt: 300, expired: true }];
  assert.deepEqual(withExpiry(invites, 99).map(invite => invite.expired), [false, false, true]);
  assert.deepEqual(withExpiry(invites, 100).map(invite => invite.expired), [true, false, true]);
});

test("somebody who is back is offered again, and nobody who is off or has no account", () => {
  const person = (staffId: string, fields: object) => ({ staffId, name: staffId, active: true, available: false, acceptsAssignments: true, awayUntil: undefined, ...fields });
  const settings = { staffId: "me", policy: { areas: [] }, people: [
    person("back", { awayUntil: 100 }), person("off", { acceptsAssignments: false, awayUntil: 100 }), person("gone", { active: false }), person("me", { available: true }),
  ] };
  const offered = (now: number) => eligibleFor(settings, undefined, now).map(item => item.staffId);
  assert.deepEqual(offered(99), ["me"]);
  assert.deepEqual(offered(100), ["me", "back"]);
});

test("a line that got stuck says so, with a button to send it again, without an answer from the server", () => {
  const shown = (item: object) => {
    const view = { tickets: [{ id: "t1", ref: "POS-0001" }], send: { id: "s1", what: { kind: "reply", body: "Hello" }, state: "going", sendAt: 1,
      items: [{ ticketId: "t1", state: "waiting", stuck: false, ...item }] } } as unknown as ComponentProps<typeof SameSent>["view"];
    const client = new ConvexReactClient("https://example.invalid");
    return renderToStaticMarkup(h(ConvexProvider, { client }, h(LanguageProvider, { initial: "en" } as ComponentProps<typeof LanguageProvider>, h(SameSent, { view }))));
  };
  for (const stuck of [{ stuckAt: Date.now() - 1 }, { stuck: true }]) assert.match(shown(stuck), /Not sent yet.*<button/);
  // Still on its way, also when the server is from before `stuckAt`.
  for (const going of [{ stuckAt: Date.now() + 60_000 }, {}]) assert.doesNotMatch(shown(going), /Not sent yet|<button/);
});
