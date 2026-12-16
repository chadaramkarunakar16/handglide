import type { Action } from "./actions.ts";

/** "block" is never done. "confirm" waits for the user's Allow. */
export interface Verdict {
  risk: "none" | "confirm" | "block";
  note: string;
}

/** Paying, signing in, passwords and codes: refused, however it is worded. */
const BLOCKED = /\b(pass ?words?|passcode|passphrase|pin|otp|one[- ]time (?:code|password)|verification code|2fa|cvv|cvc|card number|credit card|debit card|bank|net ?banking|upi|pay(?:ment)?|pay now|checkout|check out|buy now|purchase|place (?:the |your )?order|transfer|wire|sign ?in|log ?in|login|sign ?up|create (?:an )?account|authenticate|private key|seed phrase)\b/i;

/** Checks that a person, not a program, is at the computer: never HandGlide's to answer. */
const HUMAN_CHECK = /(captcha|\bnot a (?:robot|bot)\b|\b(?:are|you(?:'| a)re) (?:a )?human\b|\bhuman verification\b)/i;

/** Things that cannot be taken back, or that other people will see. */
const NEEDS_YES = /\b(send|post|publish|tweet|submit|delete|remove|erase|discard|empty|clear|uninstall|format|reset|confirm|apply|save changes|overwrite|replace all|share|invite|reply|comment|close|quit|exit|shut ?down|restart|sign ?out|log ?out|unsubscribe|accept|agree|allow|grant|install|download|run|execute|forward|archive|move to|trash)\b/i;

/** Putting away a banner or pop-up loses nothing. */
const BANNER = /\b(banner|pop-?up|tooltip|welcome|advert(?:isement)?)\b/i;
const bannerClose = (label: string) => (BANNER.test(label) && !/\b(tab|window|app|program)\b/i.test(label) ? label.replace(/\b(close|dismiss)\b/gi, "") : label);

/** Where typed text is a command. */
const SHELLS = new Set(["console", "mintty", "alacritty", "wezterm-gui"]);

const SAID: Record<string, string> = { send: "send something", delete: "delete something", settings: "change a setting" };

export function assess(action: Action, target: string, modelRisk: string, program: string): Verdict {
  if (action.kind === "wait" || action.kind === "window" || action.kind === "scroll") return { risk: "none", note: "" };
  const risk = ["none", "send", "delete", "submit", "settings", "pay", "signin", "password", "other"].includes(modelRisk) ? modelRisk : "other";
  const label = `${target} ${action.kind === "open_url" ? action.url : ""}`;
  if (risk === "pay" || risk === "signin" || risk === "password" || BLOCKED.test(label)) return { risk: "block", note: "this looks like paying, signing in or a password" };
  if (HUMAN_CHECK.test(label)) return { risk: "block", note: "this is a check that you are a person, which only you can do" };
  const enter = action.kind === "key" && action.key === "enter";
  if (SHELLS.has(program.toLowerCase()) && (action.kind === "type" || action.kind === "key")) return { risk: "confirm", note: "this goes into a command window" };
  if (risk !== "none") return { risk: "confirm", note: enter ? "pressing Enter here may send or submit something" : `this may ${SAID[risk] ?? "be hard to undo"}` };
  if ((action.kind === "click" || enter) && NEEDS_YES.test(bannerClose(label))) return { risk: "confirm", note: "this may send, delete or change something" };
  if (action.kind === "key" && action.key === "w" && action.mods.includes("ctrl")) return { risk: "confirm", note: "this closes a tab" };
  if (action.kind === "key" && action.key === "delete") return { risk: "confirm", note: "this may delete something" };
  return { risk: "none", note: "" };
}
