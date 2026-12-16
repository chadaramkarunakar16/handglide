/**
 * The model only suggests. A tool call becomes an Action here or it is not run at all. No network, files or processes,
 * so every rule can be tested.
 */

export interface Screen {
  /** The primary display in real pixels. */
  left: number;
  top: number;
  width: number;
  height: number;
}

import { BROWSERS, type Browser } from "./browsers.ts";
export type Action =
  | { kind: "click"; x: number; y: number; button: "left" | "right"; count: 1 | 2 }
  | { kind: "type"; text: string }
  | { kind: "key"; key: string; mods: string[] }
  | { kind: "scroll"; x: number; y: number; notches: number }
  | { kind: "drag"; x: number; y: number; x2: number; y2: number }
  | { kind: "open_app"; name: string }
  | { kind: "open_url"; url: string; browser?: Browser; where?: "mine" | "guest" }
  | { kind: "window"; place: string }
  | { kind: "wait"; seconds: number };

export type Parsed = { ok: true; action: Action } | { ok: false; reason: string };

export const PLACES = ["left", "right", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right", "center", "full", "minimize"];
export const MAX_TYPE = 600;
export const COLORS = ["white", "yellow", "cyan", "green", "orange"];

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
export const clean = (v: unknown, n: number) =>
  typeof v === "string" ? v.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, n) : "";

/** 0 to 1000 across the picture, turned into a spot on the real screen. */
export function toScreen(x: unknown, y: unknown, s: Screen): { x: number; y: number } | null {
  const a = num(x);
  const b = num(y);
  if (a === null || b === null || a < 0 || b < 0 || a > 1000 || b > 1000) return null;
  return {
    x: Math.round(s.left + Math.min(s.width - 1, (a / 1000) * s.width)),
    y: Math.round(s.top + Math.min(s.height - 1, (b / 1000) * s.height)),
  };
}

const PLAIN = new Set(["enter", "tab", "esc", "space", "backspace", "delete", "home", "end", "pageup", "pagedown", "win", "left", "up", "right", "down", ...Array.from({ length: 12 }, (_, i) => `f${i + 1}`)]);
const CTRL = new Set("acvxzysflrtwnpdbk".split(""));
const ZOOM = new Set(["plus", "minus", "0"]);
const SHIFTABLE = new Set(["tab", "enter", "left", "right", "up", "down", "home", "end", "pageup", "pagedown"]);
const NAMES: Record<string, string> = { escape: "esc", return: "enter", super: "win", windows: "win", meta: "win", cmd: "win", control: "ctrl", "+": "plus", "-": "minus" };

/** Only these presses are ever sent: no Alt+F4, no Ctrl+Alt+anything, the Windows key only on its own. */
export function parseKeys(combo: unknown): { ok: true; key: string; mods: string[] } | { ok: false; reason: string } {
  const parts = clean(combo, 40).toLowerCase().split("+").map((p) => p.trim()).filter(Boolean).map((p) => NAMES[p] ?? p);
  const key = parts.pop();
  if (!key) return { ok: false, reason: "no key was named" };
  const mods = [...new Set(parts)].sort();
  const no = { ok: false as const, reason: `the key combination "${clean(combo, 40)}" is not allowed` };
  if (mods.some((m) => m !== "ctrl" && m !== "shift" && m !== "alt")) return no;
  const known = PLAIN.has(key) || ZOOM.has(key) || /^[a-z0-9]$/.test(key);
  if (!known) return no;
  let ok = false;
  if (mods.length === 0) ok = PLAIN.has(key);
  else if (key === "win") ok = false;
  else if (mods.join() === "ctrl") ok = PLAIN.has(key) || CTRL.has(key) || ZOOM.has(key);
  else if (mods.join() === "shift") ok = SHIFTABLE.has(key);
  else if (mods.join() === "alt") ok = ["left", "right", "tab", "home"].includes(key);
  return ok ? { ok: true, key, mods } : no;
}

export function parseAction(name: string, args: Record<string, unknown>, screen: Screen): Parsed {
  const bad = (reason: string): Parsed => ({ ok: false, reason });
  switch (name) {
    case "click": {
      const p = toScreen(args.x, args.y, screen);
      if (!p) return bad("the point to click was missing or off the screen");
      return { ok: true, action: { kind: "click", ...p, button: args.button === "right" ? "right" : "left", count: args.double === true ? 2 : 1 } };
    }
    case "type_text": {
      const text = clean(args.text, MAX_TYPE + 1);
      if (!text) return bad("there was nothing to type");
      if (text.length > MAX_TYPE) return bad(`type at most ${MAX_TYPE} characters at a time`);
      return { ok: true, action: { kind: "type", text } };
    }
    case "press_key": {
      const k = parseKeys(args.keys);
      return k.ok ? { ok: true, action: { kind: "key", key: k.key, mods: k.mods } } : bad(k.reason);
    }
    case "scroll": {
      const p = toScreen(args.x, args.y, screen);
      if (!p) return bad("the point to scroll at was missing or off the screen");
      const amount = clamp(Math.round(num(args.amount) ?? 3), 1, 10);
      return { ok: true, action: { kind: "scroll", ...p, notches: args.direction === "up" ? amount : -amount } };
    }
    case "drag": {
      const a = toScreen(args.x, args.y, screen);
      const b = toScreen(args.to_x, args.to_y, screen);
      if (!a || !b) return bad("the start or end of the drag was missing or off the screen");
      return { ok: true, action: { kind: "drag", x: a.x, y: a.y, x2: b.x, y2: b.y } };
    }
    case "open_app": {
      const app = clean(args.name, 80);
      if (!app || /[|&<>"^%\\/*?[\]`$]/.test(app)) return bad("that is not an app name");
      return { ok: true, action: { kind: "open_app", name: app } };
    }
    case "open_url": {
      const raw = clean(args.url, 600);
      try {
        const u = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
        if (!raw || (u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) return bad("only plain web addresses are opened");
        const browser = BROWSERS.find((b) => b === args.browser);
        const where = args.where === "mine" || args.where === "guest" ? args.where : undefined;
        return { ok: true, action: { kind: "open_url", url: u.toString(), ...(browser ? { browser } : {}), ...(where ? { where } : {}) } };
      } catch {
        return bad("that is not a web address");
      }
    }
    case "window": {
      const place = clean(args.place, 20).toLowerCase();
      return PLACES.includes(place) ? { ok: true, action: { kind: "window", place } } : bad("that is not a place for a window");
    }
    case "wait":
      return { ok: true, action: { kind: "wait", seconds: clamp(num(args.seconds) ?? 1, 0.5, 5) } };
    default:
      return bad("there is no such tool");
  }
}

/** The line shown in the bar while it happens. */
export function describe(a: Action, target: string): string {
  const on = target ? ` ${target}` : "";
  switch (a.kind) {
    case "click":
      return `${a.count === 2 ? "Double-click" : a.button === "right" ? "Right-click" : "Click"}${on}`;
    case "type":
      return `Type: ${a.text.length > 40 ? `${a.text.slice(0, 40)}…` : a.text}`;
    case "key":
      return `Press ${[...a.mods, a.key].join("+")}`;
    case "scroll":
      return a.notches < 0 ? "Scroll down" : "Scroll up";
    case "drag":
      return `Drag${on}`;
    case "open_app":
      return `Open ${a.name}`;
    case "open_url":
      return `Open ${new URL(a.url).host}`;
    case "window":
      return a.place === "minimize" ? "Minimise this window" : a.place === "full" ? "Maximise this window" : `Put this window ${a.place.replace("-", " ")}`;
    case "wait":
      return "Wait";
  }
}

/** How long the screen is given to change before the model is told the action is done. */
export function settleMs(a: Action): number {
  switch (a.kind) {
    case "open_app":
    case "open_url":
      return 1600;
    case "key":
      return a.key === "enter" || a.key === "win" || a.mods.length ? 800 : 300;
    case "type":
      return 250;
    case "wait":
      return a.seconds * 1000;
    case "click":
      return 500;
    default:
      return 400;
  }
}

/** Mouse travel time for the action speed setting. */
export function mouseMs(speed: string): number {
  return speed === "deliberate" ? 700 : speed === "fast" ? 0 : 180;
}
