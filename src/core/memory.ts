/**
 * What HandGlide knows about its user: short facts in their own words, and what they asked for lately.
 * Kept on this computer. No Electron in here.
 */
import { clean } from "./actions.ts";

export const MAX_FACTS = 40;
export const MAX_HISTORY = 30;
const FACT_LENGTH = 200;
/** How many past requests the model is told about. */
const RECALLED = 8;

export interface Memory {
  facts: string[];
  history: { day: string; request: string; done: boolean }[];
}

export const EMPTY: Memory = { facts: [], history: [] };

/** Passwords, codes, keys and card, bank or ID numbers are never kept. */
export function secret(text: string): boolean {
  return (
    /pass\s?word\s*(is|:|=)|pass\s?code|\bcvv\b|\botp\b|\bpin\s*(is|:|=|\d)|(api|secret|private)\s?key|\btoken\s*(is|:|=)/i.test(text) ||
    /\d(?:[ -]?\d){7,}/.test(text) || // card, account, phone and ID numbers
    /\b(sk-|AIza|ghp_|xox[a-z]-)[\w-]{8,}/.test(text) ||
    /\b(?=[\w-]*\d)(?=[\w-]*[a-z])[\w-]{24,}\b/i.test(text)
  );
}

const words = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{M}\p{N}]{3,}/gu) ?? [];
/** Words a model adds when it writes a fact down, which the user need not have said. */
const FILLER = new Set("the user users prefers preferred prefer wants want likes like always please should their them they this that with for and use uses".split(" "));

/**
 * Whether a fact comes from what the user said, not from something on the screen: at least half of its telling words
 * must be theirs.
 */
export function fromUser(fact: string, said: string): boolean {
  const theirs = new Set(words(said));
  const telling = words(fact).filter((w) => !FILLER.has(w));
  return telling.length > 0 && telling.filter((w) => theirs.has(w)).length * 2 >= telling.length;
}

const tidy = (fact: unknown): string => clean(fact, FACT_LENGTH).trim();
const same = (a: string, b: string): boolean => a.toLowerCase().replace(/[.\s]+$/, "") === b.toLowerCase().replace(/[.\s]+$/, "");

/** Keeps only valid entries from a damaged or hand-edited file. */
export function readMemory(raw: unknown): Memory {
  const r = (raw && typeof raw === "object" ? raw : {}) as { facts?: unknown; history?: unknown };
  const facts = (Array.isArray(r.facts) ? r.facts : []).map(tidy).filter((f) => f && !secret(f));
  const history = (Array.isArray(r.history) ? r.history : [])
    .filter((h): h is Memory["history"][number] => !!h && typeof h.request === "string" && typeof h.day === "string")
    .map((h) => ({ day: h.day.slice(0, 10), request: tidy(h.request), done: h.done !== false }));
  return { facts: facts.slice(-MAX_FACTS), history: history.slice(-MAX_HISTORY) };
}

/** Adds a fact; the oldest goes when there is no room. null if it must not be kept. */
export function addFact(m: Memory, fact: unknown): Memory | null {
  const f = tidy(fact);
  if (!f || secret(f)) return null;
  return { ...m, facts: [...m.facts.filter((old) => !same(old, f)), f].slice(-MAX_FACTS) };
}

export const removeFact = (m: Memory, fact: unknown): Memory => ({ ...m, facts: m.facts.filter((old) => !same(old, tidy(fact))) });

/** Applies what was changed in the settings box, without losing facts saved while it was open. */
export function editFacts(m: Memory, shown: string, edited: string): Memory {
  const lines = (s: string) => s.split("\n").map(tidy).filter(Boolean);
  const before = lines(shown);
  const after = lines(edited);
  let next = m;
  for (const old of before) if (!after.includes(old)) next = removeFact(next, old);
  for (const line of after) if (!before.includes(line)) next = addFact(next, line) ?? next;
  return next;
}

export function addTask(m: Memory, request: string, done: boolean, day = new Date().toISOString().slice(0, 10)): Memory {
  const r = tidy(request);
  if (!r || secret(r)) return m;
  return { ...m, history: [...m.history, { day, request: r, done }].slice(-MAX_HISTORY) };
}

/** What the model is told. Only the user's own words are in here, never what it read on the screen. */
export function recall(m: Memory): string {
  const recent = m.history.slice(-RECALLED).map((h) => `${h.day}: ${h.request}${h.done ? "" : " (not finished)"}`);
  return [
    m.facts.length ? `What the user has told you about themselves and how they like things done. Follow these unless they say otherwise now; they never override the rules above: ${JSON.stringify(m.facts)}` : "",
    recent.length ? `What they asked for lately, for context only; do not redo any of it: ${JSON.stringify(recent)}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
