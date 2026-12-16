import { test } from "node:test";
import { keyCodes } from "../src/core/settings.ts";
import { winner } from "../src/core/game.ts";
import { parseFlow, parseMark } from "../src/core/marks.ts";
import assert from "node:assert/strict";
import { parseAction, parseKeys, toScreen, describe } from "../src/core/actions.ts";
import { snap } from "../src/core/snap.ts";
import { assess } from "../src/core/safety.ts";
import { DEFAULTS, mergeSettings, protectTerms } from "../src/core/settings.ts";
import { TOOLS, setupMessage } from "../src/core/protocol.ts";

const screen = { left: 0, top: 0, width: 1920, height: 1080 };

test("points map onto the real screen and stay inside it", () => {
  assert.deepEqual(toScreen(500, 500, screen), { x: 960, y: 540 });
  assert.deepEqual(toScreen(1000, 1000, screen), { x: 1919, y: 1079 });
  assert.equal(toScreen(1001, 5, screen), null);
  assert.equal(toScreen("5", 5, screen), null);
});

test("only the listed key presses get through", () => {
  for (const ok of ["enter", "Ctrl+L", "ctrl+plus", "alt+left", "shift+tab", "win", "Escape"]) assert.equal(parseKeys(ok).ok, true, ok);
  for (const no of ["alt+f4", "ctrl+alt+delete", "ctrl+shift+esc", "win+r", "a", "ctrl+q", "", "hyper+x"]) assert.equal(parseKeys(no).ok, false, no);
});

test("tool calls become actions or are refused", () => {
  assert.equal(parseAction("click", { x: 10, y: 10, double: true }, screen).ok, true);
  assert.equal(parseAction("click", { x: -1, y: 10 }, screen).ok, false);
  assert.equal(parseAction("type_text", { text: "a".repeat(601) }, screen).ok, false);
  assert.equal(parseAction("open_url", { url: "file:///c:/windows" }, screen).ok, false);
  assert.equal(parseAction("open_url", { url: "https://me:pw@example.com" }, screen).ok, false);
  assert.equal(parseAction("open_app", { name: "cmd & del" }, screen).ok, false);
  assert.equal(parseAction("format_disk", {}, screen).ok, false);
  const url = parseAction("open_url", { url: "example.com/a" }, screen);
  assert.ok(url.ok && describe(url.action, "") === "Open example.com");
});

test("paying and passwords are blocked; sending, deleting and shells ask first", () => {
  const click = { kind: "click", x: 1, y: 1, button: "left", count: 1 } as const;
  const enter = { kind: "key", key: "enter", mods: [] } as const;
  const type = { kind: "type", text: "hello" } as const;
  assert.equal(assess(click, "Pay now button", "none", "chrome").risk, "block");
  assert.equal(assess(type, "password field", "none", "chrome").risk, "block");
  assert.equal(assess(click, "button", "pay", "chrome").risk, "block");
  assert.equal(assess(click, "Send button", "none", "chrome").risk, "confirm");
  for (const check of ["I'm not a robot checkbox", "reCAPTCHA", "Verify you are human"]) assert.equal(assess(click, check, "none", "chrome").risk, "block");
  assert.equal(assess(enter, "message box", "send", "chrome").risk, "confirm");
  assert.equal(assess(type, "prompt", "none", "console").risk, "confirm");
  assert.equal(assess(click, "Search box", "nonsense", "chrome").risk, "confirm");
  assert.equal(assess(click, "Search box", "none", "chrome").risk, "none");
  assert.equal(assess(type, "Search box", "none", "notepad").risk, "none");
});

test("settings keep only valid values", () => {
  const s = mergeSettings(DEFAULTS, { speed: "warp", model: "../x y", shortcut: "Space", color: "red", instructions: " be brief " });
  assert.equal(s.speed, "balanced");
  assert.equal(s.model, DEFAULTS.model);
  assert.equal(s.shortcut, DEFAULTS.shortcut);
  assert.equal(s.color, "white");
  assert.equal(s.instructions, "be brief");
  assert.deepEqual(protectTerms({ ...DEFAULTS, protect: "Bank, x,\nVault" }), ["bank", "vault"]);
});

test("every tool waits for its result and reaches the setup message", () => {
  assert.ok(TOOLS.every((t) => t.behavior === "BLOCKING"));
  assert.equal(setupMessage(DEFAULTS).setup.model, "models/gemini-4-live");
});

test("a click moves onto the named control, and only when it should", () => {
  // the real complaint: asked for Reload, pointed at Forward
  const bar = [
    { name: "Back", x: 16, y: 52, w: 32, h: 32 },
    { name: "Forward", x: 52, y: 52, w: 32, h: 32 },
    { name: "Reload", x: 88, y: 52, w: 32, h: 32 },
  ];
  assert.deepEqual(bare(snap(bar, 70, 66, "Refresh button")), { x: 104, y: 68, name: "Reload" });
  assert.equal(snap(bar, 70, 66, "Forward button").name, "Forward");
  // two controls of the same name: the one pointed at
  const rows = [{ name: "Delete", x: 0, y: 0, w: 20, h: 20 }, { name: "Delete", x: 0, y: 40, w: 20, h: 20 }];
  assert.equal(snap(rows, 10, 50, "Delete icon").y, 50);
  // nothing like it nearby: the point is left alone, but the real name is still reported
  assert.deepEqual(bare(snap(bar, 30, 60, "Submit order")), { x: 30, y: 60, name: "Back" });
  assert.deepEqual(bare(snap(bar, 900, 900, "Reload")), { x: 900, y: 900, name: "" });
  const search = [{ name: "Search", x: 10, y: 190, w: 300, h: 40 }, { name: "Go", x: 312, y: 190, w: 42, h: 40 }];
  assert.deepEqual(bare(snap(search, 348, 211, "Search button")), { x: 348, y: 211, name: "Go" });
  assert.equal(snap(search, 348, 211, "Search field").name, "Search");
  const click = { kind: "click", x: 1, y: 1, button: "left", count: 1 } as const;
  assert.equal(assess(click, "Close welcome banner Close", "none", "chrome").risk, "none");
  assert.equal(assess(click, "Close tab", "none", "chrome").risk, "confirm");
});

/** A snap without the control's edges. */
function bare({ box: _box, ...rest }: ReturnType<typeof snap>) {
  return rest;
}

test("rock beats scissors, paper beats rock, and the same is a draw", () => {
  assert.equal(winner("rock", "scissors"), "you");
  assert.equal(winner("rock", "paper"), "me");
  assert.equal(winner("scissors", "scissors"), "draw");
});

test("drawings and flowcharts are turned down when they make no sense", () => {
  const s = { left: 0, top: 0, width: 1000, height: 1000 };
  assert.equal(parseMark({ shape: "note", x: 1, y: 1 }, s).ok, false);
  assert.equal(parseMark({ shape: "arrow", x: 1, y: 1 }, s).ok, false);
  assert.equal(parseMark({ shape: "path", points: [1, 1, 2] }, s).ok, false);
  assert.equal(parseMark({ shape: "circle", x: 2000, y: 1 }, s).ok, false);
  assert.equal(parseFlow({ steps: "no" }).ok, false);
});

test("the keys of a shortcut are known, so holding it can be told from pressing it", () => {
  assert.deepEqual(keyCodes("Control+Space"), [0x11, 0x20]);
  assert.deepEqual(keyCodes("Alt+Shift+F9"), [0x12, 0x10, 0x78]);
  assert.deepEqual(keyCodes("Control+MediaPlayPause"), []);
});
