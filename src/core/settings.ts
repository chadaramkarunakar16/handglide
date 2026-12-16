import { COLORS, clean } from "./actions.ts";
import { PROVIDERS, type Provider } from "./providers.ts";
import { LEVELS, type Level } from "./mcp.ts";

export interface Settings {
  /** Whose key is used. */
  provider: Provider;
  /** The Gemini Live model. */
  model: string;
  /** The acting model for another provider; empty means its usual one. */
  otherModel: string;
  /** Typed requests go to a cheaper turn-by-turn Gemini model; the live model is kept for voice. */
  saver: boolean;
  /** Where web pages open unless the request says otherwise. */
  browse: "mine" | "guest";
  instructions: string;
  speed: "deliberate" | "balanced" | "fast";
  shortcut: string;
  color: string;
  /** Read replies aloud: only when the request was spoken, always, or never. */
  speak: "talk" | "always" | "never";
  /** Offer two likely next steps after an answer. */
  suggest: boolean;
  /** Keep facts about the user and recent requests on this computer, and tell the model. */
  memory: boolean;
  /** What other AI apps on this computer may do through HandGlide. */
  connect: Level;
  /** One per line or comma separated: while a window with one of these in its title is open, the screen is not looked at. */
  protect: string;
}

export const DEFAULTS: Settings = {
  provider: "gemini",
  model: "gemini-4-live",
  otherModel: "",
  saver: true,
  browse: "guest",
  instructions: "",
  speed: "balanced",
  shortcut: "Control+Space",
  color: "white",
  speak: "talk",
  suggest: true,
  memory: true,
  connect: "off",
  protect: "1password, bitwarden, keepass, lastpass, dashlane, password, net banking, netbanking",
};

/** Keeps only valid values from a hand-edited file or a form. */
export function mergeSettings(base: Settings, raw: unknown): Settings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const speed = r.speed === "deliberate" || r.speed === "balanced" || r.speed === "fast" ? r.speed : base.speed;
  const model = clean(r.model, 80);
  const other = typeof r.otherModel === "string" ? clean(r.otherModel, 80) : base.otherModel;
  return {
    provider: PROVIDERS.find((p) => p === r.provider) ?? base.provider,
    browse: r.browse === "mine" || r.browse === "guest" ? r.browse : base.browse,
    saver: r.saver === undefined ? base.saver : r.saver === true || r.saver === "on",
    otherModel: /^[a-z0-9.\-\/:]*$/i.test(other) ? other : base.otherModel,
    model: /^[a-z0-9.\-]+$/i.test(model) ? model : base.model,
    instructions: typeof r.instructions === "string" ? r.instructions.trim().slice(0, 1500) : base.instructions,
    speed,
    shortcut: /^([A-Za-z]+\+)+[A-Za-z0-9]+$/.test(clean(r.shortcut, 40)) ? clean(r.shortcut, 40) : base.shortcut,
    color: COLORS.includes(String(r.color)) ? String(r.color) : base.color,
    speak: r.speak === "talk" || r.speak === "always" || r.speak === "never" ? r.speak : base.speak,
    suggest: r.suggest === true || r.suggest === "on" ? true : r.suggest === false || r.suggest === "off" ? false : base.suggest,
    memory: r.memory === true || r.memory === "on" ? true : r.memory === false || r.memory === "off" ? false : base.memory,
    connect: LEVELS.find((l) => l === r.connect) ?? base.connect,
    protect: typeof r.protect === "string" ? r.protect.slice(0, 1000) : base.protect,
  };
}

export const protectTerms = (s: Settings): string[] =>
  s.protect.split(/[,\n|]/).map((t) => t.trim().toLowerCase()).filter((t) => t.length > 1);

const KEYS: Record<string, number> = { control: 0x11, ctrl: 0x11, commandorcontrol: 0x11, cmdorctrl: 0x11, alt: 0x12, option: 0x12, shift: 0x10, super: 0x5b, meta: 0x5b, space: 0x20 };

/** The Windows codes of the keys in a shortcut, to tell whether it is still being held. Empty if one is unknown. */
export function keyCodes(shortcut: string): number[] {
  const codes = shortcut.split("+").map((k) => {
    const low = k.toLowerCase();
    const f = /^f([1-9]|1[0-9]|2[0-4])$/.exec(low);
    return KEYS[low] ?? (f ? 0x6f + Number(f[1]) : /^[a-z0-9]$/.test(low) ? low.toUpperCase().charCodeAt(0) : 0);
  });
  return codes.every(Boolean) ? codes : [];
}
