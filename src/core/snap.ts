/**
 * The model says roughly where and what; Windows knows exactly which controls are there. This lines the two up, so a click
 * lands in the middle of the named control, and the safety check reads the control's real name, not only the model's word.
 */

export interface Control {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Snap {
  x: number;
  y: number;
  /** The real name of the control that will be clicked, or "". */
  name: string;
  /** That control's edges, so it can be circled. */
  box?: Control;
}

const FILLER = new Set("the a an on in of to at this that button icon tab link field box menu item input bar option checkbox control row page toolbar browser window".split(" "));
const SAME: Record<string, string> = { refresh: "reload", preferences: "settings", options: "settings", find: "search", bin: "trash", pencil: "edit", previous: "back" };

const words = (t: string) =>
  t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").split(" ").filter((w) => w && !FILLER.has(w)).map((w) => SAME[w] ?? w);

const inside = (c: Control, x: number, y: number) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h;
const gap = (c: Control, x: number, y: number) => Math.hypot(Math.max(c.x - x, 0, x - c.x - c.w), Math.max(c.y - y, 0, y - c.y - c.h));
/** How far from the model's point a control with the right name is still believed to be the one meant. */
const REACH = 140;

export function snap(controls: Control[], x: number, y: number, target: string): Snap {
  const want = words(target);
  // "Search button" must not slide into the long search box beside it, which has the same name
  const button = /\b(button|icon)\b/i.test(target);
  const scored = controls
    .filter((c) => c.w > 0 && c.h > 0 && c.name && (!button || c.w <= c.h * 5 || inside(c, x, y)))
    .map((c) => {
      const have = new Set(words(c.name));
      // the share of the wanted words found, and of the control's words that were wanted
      const found = want.filter((w) => have.has(w)).length;
      const score = found ? (found / want.length) * 0.8 + (found / have.size) * 0.2 : 0;
      return { c, score, far: gap(c, x, y), area: c.w * c.h };
    });
  const named = scored.filter((s) => s.score >= 0.45 && s.far <= REACH).sort((a, b) => b.score - a.score || a.far - b.far || a.area - b.area)[0];
  const under = scored.filter((s) => inside(s.c, x, y)).sort((a, b) => a.area - b.area)[0];
  // what is under the point wins unless another control nearby matches the name clearly better
  if (named && (!under || named.score > under.score)) return { x: Math.round(named.c.x + named.c.w / 2), y: Math.round(named.c.y + named.c.h / 2), name: named.c.name, box: named.c };
  return { x, y, name: under?.c.name ?? "", box: under?.c };
}
