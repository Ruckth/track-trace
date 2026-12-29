/** Where the form for news and for "It works again" goes, and when it can be sent. */

type Ended = { app: boolean; chats: { state: string }[] };
/** `on`: LINE talk is switched on. `reachable`: it is, and the Project has a group. */
type Line = { on: boolean; reachable: boolean };

export function noticeWhere(ended: Ended | undefined, line: Line, appFirst: boolean) {
  // An ending goes where its news went, also to a group whose news still waits to go.
  const canLine = ended ? line.on && ended.chats.some(chat => chat.state === "sent" || chat.state === "unknown" || chat.state === "waiting") : line.reachable;
  // On the News page a group's messages are only used when staff tick LINE.
  return { canLine, toApp: ended ? ended.app : appFirst || !line.reachable, toLine: canLine && (!!ended || !appFirst) };
}

/**
 * `ticked` groups must all be there, with messages enough. The app shows an
 * ending whatever LINE can take, also when no group is left to tell.
 */
export function noticeReady({ ending, toApp, toLine, ticked, short, noGroups }: {
  ending: boolean; toApp: boolean; toLine: boolean; ticked: number; short: boolean; noGroups: boolean;
}) {
  const app = ending && toApp;
  return toLine ? (app && noGroups) || (ticked > 0 && (!short || app)) : toApp;
}
