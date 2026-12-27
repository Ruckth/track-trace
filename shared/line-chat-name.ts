type Named = { kind: "group" | "room" | "user"; name?: string; displayNameOverride?: string };
const unnamedChat = { group: "LINE group", room: "LINE room", user: "LINE user" };

/** Our name for a chat, else LINE's while it is kept, else what kind of chat it is. */
export const shownName = (chat: Named) => chat.displayNameOverride ?? chat.name ?? unnamedChat[chat.kind];
