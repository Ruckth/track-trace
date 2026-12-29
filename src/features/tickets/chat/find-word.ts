import { createContext } from "react";

/** The word somebody looks for in this chat. The texts underline it. */
export const FindWord = createContext("");

/** What was typed is searched as it is, also a bracket or a star. Thai has no spaces, so a word may stand inside another. */
const pattern = (word: string, group = "") => new RegExp(`${group && "("}${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}${group && ")"}`, "giu");
export const hasWord = (text: string, word: string) => pattern(word).test(text);
/** Every second part is the word. */
export const splitAtWord = (text: string, word: string) => text.split(pattern(word, "group"));
