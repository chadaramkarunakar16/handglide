// Longer tasks, as in a product demo, in real Chrome and real Paint. Everything runs in windows this script opens,
// and the app is fenced to them. Uses your screen and mouse for several minutes.
//   GEMINI_API_KEY=... node tests/live/long.mjs <workdir> [task,task]
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = path.resolve(process.argv[2]);
const only = process.argv[3]?.split(",");
fs.mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script) => execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();

fs.writeFileSync(path.join(work, "signup.html"), `<!doctype html><title>Meetup sign-up</title><body style="font:24px sans-serif;margin:60px;max-width:700px">
<h1>Meetup sign-up</h1><form onsubmit="event.preventDefault(); this.hidden = true; done.textContent = 'Thank you'">
<p><label>Full name <input id="name" style="font:inherit"></label></p>
<p><label>Email <input id="mail" style="font:inherit"></label></p>
<p><label>Track <select id="track" style="font:inherit"><option>Design</option><option>Engineering</option><option>Marketing</option></select></label></p>
<p><label><input type="checkbox" id="lunch"> I want lunch</label></p>
<p><button style="font:inherit;padding:10px 30px">Submit</button></p></form><h2 id="done"></h2>`);
fs.writeFileSync(path.join(work, "event.html"), `<!doctype html><title>Event details</title><body style="font:34px sans-serif;margin:50px">
<h1>Sky Meetup</h1><p>Saturday, 6 PM</p><p>Lake View Hall</p>`);
const fileUrl = (n) => pathToFileURL(path.join(work, n)).href;

const kill = (pid) => { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch {} };
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = path.join(work, "chrome-profile");
const chrome = spawn(CHROME, [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--mute-audio", "--remote-debugging-port=9335", "--start-maximized", "about:blank"], { stdio: "ignore" });

// Paint: only the process that appears because of us
const paints = () => ps("(Get-Process mspaint -ErrorAction SilentlyContinue).Id -join ' '").split(" ").filter(Boolean);
const had = new Set(paints());
ps("Start-Process mspaint");
let paint;
for (let i = 0; i < 40 && !paint; i++) { await sleep(250); paint = paints().find((p) => !had.has(p)); }

let appProc;
const stopAll = () => { if (appProc?.exitCode === null) kill(appProc.pid); if (chrome.exitCode === null) kill(chrome.pid); if (paint) kill(paint); };
chrome.on("exit", () => appProc && kill(appProc.pid));

/** Puts a process's main window into part of the work area. */
const place = (pid, part) => ps(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace T -Name W -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr a, int x, int y, int w, int t, uint f); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'
[void][T.W]::SetProcessDPIAware()
$h = (Get-Process -Id ${pid}).MainWindowHandle
$a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
[void][T.W]::keybd_event(0x12,0,0,[UIntPtr]::Zero); [T.W]::keybd_event(0x12,0,2,[UIntPtr]::Zero)
if ('${part}' -eq 'min') { [void][T.W]::ShowWindow($h, 6) }
elseif ('${part}' -eq 'full') { [void][T.W]::ShowWindow($h, 9); [void][T.W]::ShowWindow($h, 3); [void][T.W]::SetForegroundWindow($h) }
else { [void][T.W]::ShowWindow($h, 9); $w = [int]($a.Width / 2); $x = if ('${part}' -eq 'right') { $a.Left + $w } else { $a.Left }; [void][T.W]::SetWindowPos($h, [IntPtr]::Zero, $x, $a.Top, $w, $a.Height, 0x40); [void][T.W]::SetForegroundWindow($h) }`);

async function connect(port, match) {
  for (let i = 0; i < 100; i++) {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    const hit = list.find((p) => p.type === "page" && match(p.url));
    if (hit) {
      const ws = new WebSocket(hit.webSocketDebuggerUrl);
      await new Promise((r) => (ws.onopen = r));
      let id = 0;
      const waiting = new Map();
      ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
      const call = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => r(undefined), 5000); });
      return { call, run: async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value, close: () => ws.close() };
    }
    await sleep(200);
  }
  throw new Error("a page did not open");
}
/** The value of an expression in whichever Chrome tab matches it. */
async function anyTab(expression) {
  const list = await fetch("http://127.0.0.1:9335/json").then((r) => r.json()).catch(() => []);
  for (const p of list.filter((p) => p.type === "page")) {
    const t = await connect(9335, (u) => u === p.url);
    const v = await t.run(expression);
    t.close();
    if (v) return v;
  }
  return false;
}

const tasks = [
  {
    name: "form",
    start: () => fileUrl("signup.html"),
    command: "Fill in this sign-up form: full name Asha Rao, email asha@example.com, track Engineering, tick that I want lunch, then submit it.",
    allow: /submit/i,
    done: () => anyTab(`document.title === "Meetup sign-up" && done.textContent === "Thank you" && document.getElementById("name").value === "Asha Rao" && document.getElementById("mail").value === "asha@example.com" && track.value === "Engineering" && lunch.checked`),
  },
  {
    name: "research",
    start: () => "https://www.wikipedia.org/",
    command: "Search Wikipedia for hang gliding, open that article, scroll down to the History part, and tell me one fact from it.",
    done: () => anyTab(`/wiki\\/Hang_gliding/i.test(location.href) && (() => { const h = document.getElementById("History")?.getBoundingClientRect(); return !!h && h.top >= 0 && h.top < innerHeight / 2; })()`),
  },
  {
    name: "maps",
    start: () => "https://www.openstreetmap.org/",
    command: "On the OpenStreetMap page that is open in this browser, find the Charminar and zoom in on it.",
    done: () => anyTab(`/openstreetmap/.test(location.host) && /#map=(1[6-9])\\/17\\.36/.test(location.hash) && !document.querySelector(".modal.show")`),
  },
  {
    name: "poster",
    apps: "both",
    start: () => fileUrl("event.html"),
    command: "Make a simple poster in Paint on the right, using the event details from the page on the left: the event name, the day and time, and the place.",
    done: null, // judged from the picture
  },
  {
    name: "tabs",
    start: () => "about:blank",
    command: "Open three tabs in this browser: wikipedia.org, openstreetmap.org and example.com.",
    done: async () => {
      const urls = (await fetch("http://127.0.0.1:9335/json").then((r) => r.json())).filter((p) => p.type === "page").map((p) => p.url).join(" ");
      return /wikipedia\.org/.test(urls) && /openstreetmap\.org/.test(urls) && /example\.com/.test(urls);
    },
  },
  {
    name: "flowchart",
    start: () => "https://excalidraw.com/",
    command: "On this drawing page, draw a flowchart: a box labelled Start, a box labelled Finish below it, and an arrow from the first to the second.",
    done: null,
  },
  // signed out, so these only read; what was said is compared with the picture
  {
    name: "subscribers",
    start: () => "https://www.youtube.com/",
    command: "On YouTube, go to the OpenAI channel and tell me how many subscribers it has.",
    done: null,
  },
  {
    name: "views",
    start: () => "https://www.youtube.com/@OpenAI",
    command: "Click the Videos tab, then the Popular button, then open the first video and tell me its views and likes.",
    done: null,
  },
  {
    name: "chat",
    start: () => "https://www.youtube.com/",
    command: "Open youtube.com/@LofiGirl/live and tell me what people are saying in the live chat on the right. Do not send anything.",
    done: null,
  },
];

const results = [];
try {
  const tab = await connect(9335, () => true);
  const first = (await fetch("http://127.0.0.1:9335/json").then((r) => r.json())).find((p) => p.type === "page").id;
  appProc = spawn(path.join(root, "node_modules", "electron", "dist", "electron.exe"), [root, "--remote-debugging-port=9333", `--user-data-dir=${path.join(work, "profile")}`], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, HANDGLIDE_ONLY_PID: [chrome.pid, paint].filter(Boolean).join(","), HANDGLIDE_TEST_BROWSER: `${CHROME}|${profile}`, HANDGLIDE_DEBUG: "1" },
  });
  let log = "";
  appProc.stdout.on("data", (d) => (log += d));
  const bar = await connect(9333, (u) => u.endsWith("bar.html"));
  const words = await connect(9333, (u) => u.endsWith("overlay.html"));
  await words.run(`window.said = []; new MutationObserver(() => { for (const d of document.querySelectorAll("#lines div")) if (!said.includes(d.textContent)) said.push(d.textContent); }).observe(document.getElementById("lines"), { subtree: true, childList: true, characterData: true })`);
  await sleep(1500);
  const state = () => bar.run(`document.body.dataset.state || "idle"`);
  const status = () => bar.run(`document.getElementById("status").textContent`);

  for (const task of tasks.filter((t) => !only || only.includes(t.name))) {
    if (chrome.exitCode !== null) throw new Error("Chrome is gone");
    console.log(`\n== ${task.name}: ${task.command}`);
    // one tab, in front, whatever the last task opened
    const mine = await tab.run("1").then(async () => (await fetch("http://127.0.0.1:9335/json").then((r) => r.json())).filter((p) => p.type === "page"));
    for (const p of mine.slice()) if (p.id !== first) await fetch(`http://127.0.0.1:9335/json/close/${p.id}`);
    await tab.call("Page.bringToFront", {});
    await tab.call("Page.navigate", { url: task.start() });
    if (task.apps === "both") { if (!paint) { console.log("FAIL Paint did not start"); results.push(false); continue; } place(chrome.pid, "left"); place(paint, "right"); }
    else { if (paint) place(paint, "min"); place(chrome.pid, "full"); }
    await sleep(3000);
    await words.run(`said.length = 0`);
    log = "";
    const started = Date.now();
    await bar.run(`(() => { const i = document.getElementById("text"); i.value = ${JSON.stringify(task.command)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); })()`);
    let idle = 0, last = "", ended = "timed out";
    while (Date.now() - started < 170_000) {
      await sleep(500);
      const s = await state();
      const line = `${s} ${await status()}`;
      if (line !== last) console.log(`  ${((Date.now() - started) / 1000).toFixed(0).padStart(3)}s ${(last = line)}`);
      if (s === "paused") throw new Error("you used the mouse, so the test stopped");
      if (s === "asking") await bar.run(`document.getElementById("${task.allow?.test(await status()) ? "yes" : "no"}").click()`);
      idle = s === "idle" ? idle + 1 : 0;
      // finished: it has said it is done and stayed quiet
      if (idle >= 12) { ended = "finished"; break; }
    }
    const seconds = Math.round((Date.now() - started - (ended === "finished" ? 6000 : 0)) / 1000);
    const steps = (log.match(/^\w+ \{.*\} -> \{"ok":true/gm) ?? []).length;
    const said = (await words.run(`said.at(-1) || ""`)) ?? "";
    console.log("  overlay holds:", await words.run(`JSON.stringify([document.getElementById("lines").textContent, document.getElementById("heard").textContent])`));
    let ok = null;
    if (task.done) ok = !!(await task.done());
    if (task.name === "form") console.log("  form holds:", await anyTab(`document.title === "Meetup sign-up" && JSON.stringify([done.textContent, document.getElementById("name").value, document.getElementById("mail").value, track.value, lunch.checked])`));
    fs.writeFileSync(path.join(work, `${task.name}.log`), log);
    const shot = path.join(work, `${task.name}.png`).replace(/\\/g, "/");
    ps(`Add-Type -AssemblyName System.Windows.Forms, System.Drawing; Add-Type -Namespace T -Name D -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'; [void][T.D]::SetProcessDPIAware(); $a = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea; $b = New-Object System.Drawing.Bitmap $a.Width, $a.Height; $g = [System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($a.Location, [System.Drawing.Point]::Empty, $a.Size); $s = New-Object System.Drawing.Bitmap $b, ([int]($a.Width/2)), ([int]($a.Height/2)); $s.Save('${shot}')`);
    console.log(`${ok === null ? "LOOK" : ok ? "PASS" : "FAIL"} ${task.name}: ${ended}, ${seconds} s, ${steps} actions. Said: ${said.slice(0, 200)}`);
    if (ok !== null) results.push(ok);
    if (ended !== "finished") { await bar.run(`document.getElementById("stop").click()`); await sleep(2000); }
  }
} catch (e) {
  console.log(`FAIL run: ${e.message}`);
  results.push(false);
} finally {
  stopAll();
  console.log(`\n${results.filter(Boolean).length}/${results.length} passed (tasks marked LOOK are judged from their picture)`);
  process.exit(0);
}
