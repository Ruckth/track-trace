type Named = { kind: "group" | "room" | "user"; name?: string; displayNameOverride?: string };
export const unnamedChat = { group: "LINE group", room: "LINE room", user: "LINE user" };
const day = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Bangkok", day: "numeric", month: "short" });

/** Our name for a chat, else LINE's while it is kept, else what kind of chat it is. */
export const shownName = (chat: Named) => chat.displayNameOverride ?? chat.name ?? unnamedChat[chat.kind];

/**
 * The same where nothing else on the line tells one chat from another: without a name, the day it was added
 * and its people follow, in a form that reads the same in both languages.
 */
export const chatName = (chat: Named & { joinedAt: number; memberCount?: number }) => chat.displayNameOverride ?? chat.name
  ?? [shownName(chat), day.format(chat.joinedAt), ...(chat.memberCount === undefined ? [] : [`👤 ${chat.memberCount}`])].join(" · ");
