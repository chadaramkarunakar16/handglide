/**
 * Things drawn over the screen to show the user something. The model gives points from 0 to 1000; here they become
 * real screen pixels, or the drawing is turned down.
 */
import { clean, toScreen, type Screen } from "./actions.ts";

export const SHAPES = ["circle", "box", "arrow", "path", "note"] as const;
export const MAX_STEPS = 6;
export const MAX_MARKS = 24;
const MAX_POINTS = 200;

export interface Mark {
  shape: (typeof SHAPES)[number] | "flow";
  /** x, y pairs in screen pixels. circle and box: two opposite corners. arrow: tail, head. note: one point. */
  points: number[];
  text: string;
  /** For a flowchart, which the app lays out itself; text is its title. */
  steps?: { title: string; detail: string }[];
}

export type ParsedMark = { ok: true; mark: Mark } | { ok: false; reason: string };

/** Half the size of a circle drawn round a single point. */
const SPOT = 34;

export function parseMark(args: Record<string, unknown>, screen: Screen): ParsedMark {
  const bad = (reason: string): ParsedMark => ({ ok: false, reason });
  const shape = SHAPES.find((s) => s === args.shape);
  if (!shape) return bad("that is not a shape that can be drawn");
  const text = clean(args.text, 140);
  if (shape === "path") {
    const list = Array.isArray(args.points) ? args.points : [];
    if (list.length < 4 || list.length % 2 || list.length > MAX_POINTS * 2) return bad(`a path needs 2 to ${MAX_POINTS} points, given as x, y, x, y`);
    const points: number[] = [];
    for (let i = 0; i < list.length; i += 2) {
      const p = toScreen(list[i], list[i + 1], screen);
      if (!p) return bad("a point of the path was off the screen");
      points.push(p.x, p.y);
    }
    return { ok: true, mark: { shape, points, text } };
  }
  const a = toScreen(args.x, args.y, screen);
  if (!a) return bad("the place to draw was missing or off the screen");
  const b = toScreen(args.to_x, args.to_y, screen);
  if (shape === "note") return text ? { ok: true, mark: { shape, points: [a.x, a.y], text } } : bad("a note needs words");
  if (shape === "arrow") return b ? { ok: true, mark: { shape, points: [a.x, a.y, b.x, b.y], text } } : bad("an arrow needs where it points, as to_x and to_y");
  const points = b ? [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)] : [a.x - SPOT, a.y - SPOT, a.x + SPOT, a.y + SPOT];
  return { ok: true, mark: { shape, points, text } };
}

export function parseFlow(args: Record<string, unknown>): ParsedMark {
  const steps = (Array.isArray(args.steps) ? args.steps : [])
    .map((s: any) => ({ title: clean(s?.title, 60), detail: clean(s?.detail, 160) }))
    .filter((s) => s.title);
  if (steps.length < 2 || steps.length > MAX_STEPS) return { ok: false, reason: `a flowchart needs 2 to ${MAX_STEPS} steps, each with a title` };
  return { ok: true, mark: { shape: "flow", points: [], text: clean(args.title, 80), steps } };
}
