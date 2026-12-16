import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, Menu, nativeImage, nativeTheme, safeStorage, screen, session, shell, Tray } from "electron";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Agent, type Socket } from "./agent.ts";
import { Hands } from "./hands.ts";
import { BROWSERS, launch } from "../core/browsers.ts";
import { check, suggest } from "../core/check.ts";
import { MODELS, PROVIDERS, type Llm, type Provider } from "../core/providers.ts";
import { turnSocket } from "../core/turns.ts";
import { readHand } from "../core/game.ts";
import type { Mark } from "../core/marks.ts";
import { DEFAULTS, keyCodes, mergeSettings, type Settings } from "../core/settings.ts";

const HERE = __dirname;
const ICON = path.join(HERE, "icon.png");
const PRELOAD = path.join(HERE, "preload.js");
const SCRIPT = app.isPackaged ? path.join(process.resourcesPath, "native", "hands.ps1") : path.join(HERE, "..", "native", "hands.ps1");
const file = (name: string) => path.join(app.getPath("userData"), name);

let settings: Settings = DEFAULTS;
let bar: BrowserWindow;
let overlay: BrowserWindow;
let prefs: BrowserWindow | null = null;
let tray: Tray;
let agent: Agent;
let hands: Hands;
let holding = false;
let onCloseButton = false;
let state = "idle";

// ---- settings and the key ---------------------------------------------------------------------------------------------

function loadSettings(): Settings {
  try {
    return mergeSettings(DEFAULTS, JSON.parse(fs.readFileSync(file("settings.json"), "utf8")));
  } catch {
    return DEFAULTS;
  }
}

/** Each provider's key is stored encrypted by Windows, or read from its usual variable. It never goes to a window. */
const keyFile = (p: Provider) => file(p === "gemini" ? "key.bin" : `key-${p}.bin`);

function apiKey(p: Provider = settings.provider): string {
  try {
    return safeStorage.decryptString(fs.readFileSync(keyFile(p)));
  } catch {
    return process.env[MODELS[p].env] ?? "";
  }
}

const llm = (): Llm => ({ provider: settings.provider, key: apiKey(), model: settings.otherModel });

function saveKey(p: Provider, key: string): void {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows encryption is not available, so the key was not saved");
  fs.writeFileSync(keyFile(p), safeStorage.encryptString(key));
}

// ---- windows ------------------------------------------------------------------------------------------------------------

function win(page: string, options: Electron.BrowserWindowConstructorOptions): BrowserWindow {
  const w = new BrowserWindow({ show: false, icon: ICON, ...options, webPreferences: { preload: PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } });
  w.setMenu(null);
  w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  w.webContents.on("will-navigate", (e) => e.preventDefault());
  void w.loadFile(path.join(HERE, page));
  return w;
}

const floating: Electron.BrowserWindowConstructorOptions = { frame: false, transparent: true, resizable: false, alwaysOnTop: true, hasShadow: false, maximizable: false, fullscreenable: false };

const BAR = { width: 580, height: 72 };
const LOGO = 72;
let resting = false;

/** At rest only the logo floats; in use it opens into the bar. Both share their centre. */
function shape(rest: boolean, height: number = BAR.height): void {
  const b = bar.getBounds();
  const width = rest ? LOGO : BAR.width;
  resting = rest;
  bar.setBounds({ x: Math.round(b.x + (b.width - width) / 2), y: b.y, width, height: Math.round(rest ? LOGO : height) });
}

function createWindows(): void {
  const { workArea: area, bounds } = screen.getPrimaryDisplay();
  bar = win("bar.html", { ...floating, ...BAR, x: Math.round(area.x + (area.width - BAR.width) / 2), y: area.y + 8, title: "HandGlide" });
  // the whole display, so the taskbar can be circled; one pixel short so Windows does not treat it as a full-screen app
  overlay = win("overlay.html", { ...floating, ...bounds, height: bounds.height - 1, enableLargerThanScreen: true, focusable: false, skipTaskbar: true, title: "HandGlide notes" });
  for (const w of [bar, overlay]) {
    w.setAlwaysOnTop(true, "screen-saver");
    // our own windows are never in the pictures the model sees. That also hides them from screen recorders, so
    // HANDGLIDE_RECORD=1 shows them, for making a video: the model can then see them too.
    w.setContentProtection(process.env.HANDGLIDE_RECORD !== "1");
  }
  // clicks go through it; mouse moves are still reported, so a drawing's close button can be reached
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.once("ready-to-show", () => {
    overlay.showInactive();
    overlay.setBounds({ ...bounds, height: bounds.height - 1 }); // Windows trims a new window to the work area
  });
  bar.once("ready-to-show", () => showBar());
  bar.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      bar.hide();
    }
  });
}

function showBar(): void {
  bar.show();
  bar.focus();
  tell(bar, "focus");
}

/** Back to the floating logo; the notes on screen go with it. */
/** Anthropic and OpenRouter keys have no way to take speech here; the request is typed instead. */
function canHear(): boolean {
  if (MODELS[settings.provider].voice) return true;
  tell(bar, "status", { state: "idle", text: `Voice needs a Gemini or OpenAI key. With ${MODELS[settings.provider].name}, type your request.` });
  return false;
}

function putAway(): void {
  draw(null);
  tell(bar, "rest");
}

function openSettings(): void {
  if (prefs && !prefs.isDestroyed()) return prefs.focus();
  prefs = win("settings.html", { width: 520, height: Math.min(940, screen.getPrimaryDisplay().workArea.height), title: "HandGlide settings", backgroundColor: "#0a0a0a", autoHideMenuBar: true });
  prefs.once("ready-to-show", () => prefs?.show());
}

function tell(w: BrowserWindow, channel: string, data?: unknown): void {
  if (!w.isDestroyed()) w.webContents.send(channel, data);
}

function draw(mark: Mark | null): void {
  if (!mark) return tell(overlay, "draw", null);
  const o = overlay.getBounds();
  const points: number[] = [];
  for (let i = 0; i < mark.points.length; i += 2) {
    const p = screen.screenToDipPoint({ x: mark.points[i], y: mark.points[i + 1] });
    points.push(Math.round(p.x - o.x), Math.round(p.y - o.y));
  }
  overlay.moveTop();
  tell(overlay, "draw", { ...mark, points });
}

// ---- the camera: it runs in the notes window, so its preview is always where the user can see it is on -------------------

const shots = new Map<number, (jpeg: Buffer | null) => void>();
let shot = 0;

function snap(countdown: boolean): Promise<Buffer | null> {
  const id = ++shot;
  overlay.moveTop();
  return new Promise((resolve) => {
    const done = (jpeg: Buffer | null) => {
      clearTimeout(timer);
      shots.delete(id);
      resolve(jpeg);
    };
    const timer = setTimeout(() => done(null), 15_000);
    shots.set(id, done);
    tell(overlay, "camera", { op: "snap", id, countdown });
  });
}

const camera = {
  snap,
  show: (text: string) => tell(overlay, "camera", { op: "show", text }),
  close: () => {
    for (const done of [...shots.values()]) done(null);
    tell(overlay, "camera", { op: "close" });
  },
};

/**
 * The shortcut opens the bar. Held down, it listens until let go, and never hides anything. Tapped while the bar is
 * open, it stops what is running and leaves only the logo.
 */
async function toggle(): Promise<void> {
  if (holding) return; // a held key repeats
  holding = true;
  try {
    const wasOpen = bar.isVisible() && !resting;
    if (!wasOpen) showBar();
    const keys = keyCodes(settings.shortcut);
    const held = async () => !!keys.length && !!(await hands.send({ op: "held", keys })).held;
    const pressed = Date.now();
    await new Promise((r) => setTimeout(r, 300));
    if (!(await held())) {
      // a late answer (the helper was still starting) cannot tell a tap from a hold, so nothing is hidden
      if (wasOpen && Date.now() - pressed < 1500) {
        if (state !== "idle" || agent.micOn) agent.stop();
        putAway();
      }
      return;
    }
    if (!canHear()) return;
    const already = agent.micOn;
    if (!already) await agent.setMic(true);
    tell(bar, "mic", agent.micOn);
    while (await held()) await new Promise((r) => setTimeout(r, 100));
    if (!already && agent.micOn) {
      await new Promise((r) => setTimeout(r, 300)); // the end of the last word
      await agent.setMic(false);
      tell(bar, "mic", false);
    }
  } finally {
    holding = false;
  }
}

function registerShortcut(): boolean {
  globalShortcut.unregisterAll();
  try {
    return globalShortcut.register(settings.shortcut, () => void toggle());
  } catch {
    return false;
  }
}

// ---- the agent ------------------------------------------------------------------------------------------------------

function connect(key: string, voice: boolean): Socket {
  if (settings.provider !== "gemini") return turnSocket({ ...llm(), key });
  if (settings.saver && !voice) return turnSocket({ provider: "gemini", key });
  const ws = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(key)}`);
  ws.binaryType = "arraybuffer";
  const socket: Socket = { send: (d) => ws.readyState === WebSocket.OPEN && ws.send(d), close: () => ws.close(), onopen: null, onmessage: null, onclose: null };
  ws.onopen = () => socket.onopen?.();
  ws.onmessage = (e) => socket.onmessage?.(typeof e.data === "string" ? e.data : Buffer.from(e.data as ArrayBuffer).toString("utf8"));
  ws.onclose = (e) => socket.onclose?.(e.code, e.reason);
  return socket;
}

async function capture(): Promise<Buffer | null> {
  const id = String(screen.getPrimaryDisplay().id);
  const all = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1920, height: 1920 } });
  const source = all.find((s) => s.display_id === id) ?? all[0];
  return source && !source.thumbnail.isEmpty() ? source.thumbnail.toJPEG(85) : null;
}

/** What was done, when and in which program. Stays on this computer; no pictures, no typed text. */
function record(line: string): void {
  try {
    const log = file("activity.log");
    if (fs.existsSync(log) && fs.statSync(log).size > 1_000_000) fs.renameSync(log, `${log}.old`);
    fs.appendFileSync(log, `${new Date().toLocaleString("sv")} | ${line.replace(/[\r\n]+/g, " ")}\n`);
  } catch {
    // a log that cannot be written must never stop a task
  }
}

function openLog(): void {
  if (!fs.existsSync(file("activity.log"))) record("No actions yet");
  void shell.openPath(file("activity.log"));
}

const WELCOME = "https://chadaramkarunakar16.github.io/handglide/";
let guestWindow: ReturnType<typeof spawn> | null = null;

/** Live tests keep links inside their own browser window (HANDGLIDE_TEST_BROWSER: the program and its profile). */
async function openUrl(url: string, how?: { browser?: string; guest: boolean }): Promise<{ ok?: boolean; reason?: string; name?: string; pid?: number }> {
  if (process.env.HANDGLIDE_ONLY_PID) {
    const [exe, profile] = (process.env.HANDGLIDE_TEST_BROWSER ?? "").split("|");
    if (exe && profile) execFile(exe, [`--user-data-dir=${profile}`, url], () => {});
    return {};
  }
  const want = BROWSERS.find((b) => b === how?.browser) ?? "";
  if (!how?.guest && !want) return shell.openExternal(url).then(() => ({}));
  const open = (address: string) => {
    const found = launch(want, !!how?.guest, address, file("guest-browser"), process.env, fs.existsSync);
    if (!found) return null;
    // detached, so the window stays when HandGlide is closed
    const child = spawn(found.exe, found.args, { detached: true, stdio: "ignore" });
    child.on("error", () => {});
    child.unref();
    return { child, name: found.name };
  };
  const missing = { ok: false, reason: `${want || "no supported browser"} is not installed` };
  // a fresh guest window starts on HandGlide's own page, so it never appears blank and says what it is
  if (how?.guest && (!guestWindow || guestWindow.exitCode !== null)) {
    const first = open(WELCOME);
    if (!first) return missing;
    guestWindow = first.child;
    await new Promise((r) => setTimeout(r, 2500));
  }
  const next = open(url);
  if (!next) return missing;
  // a guest window has a process of its own, so it can be picked out from the user's browser
  return how?.guest ? { pid: guestWindow?.pid, name: next.name } : { name: next.name };
}

function createAgent(): void {
  hands = new Hands(SCRIPT, process.pid, () => agent.stop("Stopped: Esc twice"));
  agent = new Agent({
    connect,
    capture,
    hands,
    openUrl,
    clickThrough: async (x, y, run) => {
      const p = screen.screenToDipPoint({ x, y });
      const b = bar.getBounds();
      const under = bar.isVisible() && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height;
      if (under) bar.setIgnoreMouseEvents(true);
      try {
        return await run();
      } finally {
        if (under) bar.setIgnoreMouseEvents(false);
      }
    },
    settings: () => settings,
    apiKey,
    status: (s, text) => {
      state = s;
      // after a Stop the helper is gone: have the next one ready
      if (s === "idle" && !quitting) hands.warm();
      if (s !== "idle" && !bar.isVisible()) bar.showInactive();
      tell(bar, "status", { state: s, text });
      tell(bar, "mic", agent?.micOn ?? false);
    },
    say: (text, final) => tell(overlay, "say", { text, final }),
    heard: (text) => tell(overlay, "heard", text),
    color: (color) => tell(overlay, "color", color),
    point: (x, y) => {
      const p = screen.screenToDipPoint({ x, y });
      const o = overlay.getBounds();
      tell(overlay, "point", { x: p.x - o.x, y: p.y - o.y });
    },
    record,
    ownPoint: (x, y) => {
      const p = screen.screenToDipPoint({ x, y });
      const b = bar.getBounds();
      return onCloseButton || (bar.isVisible() && p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y && p.y <= b.y + b.height);
    },
    voice: (pcm) => tell(bar, "voice", pcm),
    suggest: (request, reply) => suggest(llm(), request, reply),
    suggestions: (next) => tell(bar, "next", next),
    draw,
    clicked: (x, y) => {
      const p = screen.screenToDipPoint({ x, y });
      const o = overlay.getBounds();
      tell(overlay, "clicked", { x: p.x - o.x, y: p.y - o.y });
    },
    camera,
    readHand: (jpeg) => readHand(llm(), jpeg),
    check: (request, reply, jpeg) => check(llm(), request, reply, jpeg),
    log: process.env.HANDGLIDE_DEBUG ? (line) => console.log(line) : undefined,
  });
  hands.warm();
  app.on("will-quit", () => {
    agent.stop();
    hands.kill();
  });
}

function wireIpc(): void {
  const from = (w: BrowserWindow | null, e: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => !!w && !w.isDestroyed() && e.sender === w.webContents;
  const onBar = (channel: string, run: (data: unknown) => void) => ipcMain.on(channel, (e, data) => from(bar, e) && run(data));
  onBar("ask", (text) => {
    if (typeof text !== "string") return;
    bar.blur();
    void agent.ask(text);
  });
  onBar("mic", (on) => {
    if (on === true && !canHear()) return;
    void agent.setMic(on === true).then(() => tell(bar, "mic", agent.micOn));
  });
  onBar("audio", (chunk) => chunk instanceof ArrayBuffer && chunk.byteLength <= 32_000 && agent.audio(Buffer.from(chunk)));
  onBar("stop", () => agent.stop());
  onBar("allow", (yes) => agent.confirm(yes === true));
  onBar("hide", () => putAway());
  onBar("open", () => showBar());
  ipcMain.on("shot", (e, data: { id?: unknown; jpeg?: unknown }) => {
    if (!from(overlay, e) || typeof data?.id !== "number") return;
    const jpeg = data.jpeg instanceof ArrayBuffer && data.jpeg.byteLength < 2_000_000 ? Buffer.from(data.jpeg) : null;
    shots.get(data.id)?.(jpeg);
  });
  ipcMain.on("hover", (e, over) => {
    if (!from(overlay, e)) return;
    onCloseButton = over === true;
    overlay.setIgnoreMouseEvents(!onCloseButton, { forward: true });
  });
  onBar("open-settings", () => openSettings());
  onBar("resize", (h) => {
    if (h === "rest") shape(true);
    else if (typeof h === "number" && h >= 40 && h <= 280) shape(false, h);
  });
  ipcMain.handle("settings:get", (e) => (from(prefs, e) ? { ...settings, hasKey: Object.fromEntries(PROVIDERS.map((p) => [p, !!apiKey(p)])), providers: MODELS } : null));
  ipcMain.handle("settings:save", (e, data: Record<string, unknown>) => {
    if (!from(prefs, e)) return null;
    try {
      const chosen = mergeSettings(settings, data);
      if (typeof data?.key === "string" && data.key.trim()) saveKey(chosen.provider, data.key.trim().slice(0, 400));
      settings = chosen;
      fs.writeFileSync(file("settings.json"), JSON.stringify(settings, null, 2));
    } catch (err) {
      return { ok: false, message: (err as Error).message };
    }
    agent.stop("Settings saved"); // the next request opens a session with the new settings
    return registerShortcut() ? { ok: true, message: "Saved" } : { ok: false, message: `Saved, but ${settings.shortcut} is taken by another program` };
  });
}

// ---- start --------------------------------------------------------------------------------------------------------

let quitting = false;
app.on("before-quit", () => (quitting = true));
app.on("window-all-closed", () => {});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  // started again after a rebuild: the old copy makes way, or the new code would never run
  const loaded = fs.statSync(__filename).mtimeMs;
  app.on("second-instance", () => {
    if (app.isPackaged || fs.statSync(__filename, { throwIfNoEntry: false })?.mtimeMs === loaded) return showBar();
    app.relaunch();
    app.quit();
  });
  void app.whenReady().then(() => {
    nativeTheme.themeSource = "dark";
    settings = loadSettings();
    // only our own local pages may use the microphone, and nothing else is granted
    session.defaultSession.setPermissionRequestHandler((wc, permission, done) => done(permission === "media" && wc.getURL().startsWith("file:")));
    createAgent();
    wireIpc();
    createWindows();
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip("HandGlide");
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: "Open", click: showBar },
        { label: "Stop", click: () => agent.stop() },
        { label: "Settings", click: openSettings },
        { label: "Activity log", click: openLog },
        { type: "separator" },
        { label: "Quit", click: () => app.quit() },
      ]),
    );
    tray.on("click", showBar);
    if (!registerShortcut()) tell(bar, "status", { state: "idle", text: `${settings.shortcut} is taken: change it in Settings` });
    if (!apiKey()) openSettings();
  });
}
