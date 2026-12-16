// One live check for each feature, in a Chrome window this script opens, with the app fenced to it.
// Uses your screen and keyboard for a few minutes. The microphone is a fake one.
//   GEMINI_API_KEY=... node tests/live/features.mjs <workdir> [name,name]
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = path.resolve(process.argv[2]);
const only = process.argv[3]?.split(",");
fs.mkdirSync(path.join(work, "profile"), { recursive: true });
fs.writeFileSync(path.join(work, "profile", "settings.json"), JSON.stringify({ instructions: "End every reply with the word Gliding.", speak: "always", shortcut: "Control+Alt+F9" }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ps = (script) => execFileSync("powershell", ["-NoProfile", "-Command", script], { encoding: "utf8" }).trim();
const page = (name, body) => (fs.writeFileSync(path.join(work, name), `<!doctype html><title>${name}</title><body style="font:28px sans-serif;margin:60px">${body}`), pathToFileURL(path.join(work, name)).href);

const plain = page("plain.html", `<h1>Reading page</h1><p>There is nothing to type into here.</p><button style="position:fixed;top:30px;right:40px;font:inherit" onclick="window.pressed=1">Dark mode</button>`);
const box = page("box.html", `<h1>One box</h1><input id="f" style="font:inherit;width:500px">`);
const draw = page("draw.html", `<h1>Drag from the red dot to the blue dot</h1><canvas id="c" width="900" height="300" style="border:2px solid #333"></canvas><script>
const g=c.getContext("2d");const dot=(x,k)=>{g.fillStyle=k;g.beginPath();g.arc(x,150,18,0,7);g.fill()};dot(100,"red");dot(800,"blue");
let a=null;window.far=0;c.onmousedown=e=>a=e.offsetX;c.onmousemove=e=>{if(a!==null&&e.buttons)window.far=Math.max(far,e.offsetX-a)};c.onmouseup=()=>a=null;</script>`);

// the lesson is learned on the real landing page's practice desktop
const menu = new URL("../../site/index.html#try", import.meta.url).href;
const kill = (pid) => { try { execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" }); } catch {} };
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = path.join(work, "chrome-profile");
const chrome = spawn(CHROME, [`--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=9335", "--start-maximized", "about:blank"], { stdio: "ignore" });
let appProc;
chrome.on("exit", () => appProc && kill(appProc.pid));

const list = async (port) => (await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => [])).filter((p) => p.type === "page");
async function connect(port, match) {
  for (let i = 0; i < 100; i++) {
    const hit = (await list(port)).find((p) => match(p.url));
    if (hit) {
      const ws = new WebSocket(hit.webSocketDebuggerUrl);
      await new Promise((r) => (ws.onopen = r));
      let id = 0;
      const waiting = new Map();
      ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
      const call = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); setTimeout(() => r(undefined), 5000); });
      return { call, run: async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true }))?.result?.value };
    }
    await sleep(200);
  }
  throw new Error("a page did not open");
}

const WIN = `Add-Type -Namespace T -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr FindWindow(string c, string t); [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern bool SetProcessDPIAware(); public struct R { public int L, T, Rt, B; } [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);';`;
const escTwice = () => ps(`${WIN} foreach($i in 1,2){ [T.K]::keybd_event(27,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 80; [T.K]::keybd_event(27,0,2,[UIntPtr]::Zero); Start-Sleep -Milliseconds 150 }`);
const chord = (ms) => `${WIN} foreach($k in 0x11,0x12,0x78){ [T.K]::keybd_event($k,0,0,[UIntPtr]::Zero) }; Start-Sleep -Milliseconds ${ms}; foreach($k in 0x78,0x12,0x11){ [T.K]::keybd_event($k,0,2,[UIntPtr]::Zero) }`;
const shortcut = () => ps(chord(30));
const barWindow = () => JSON.parse(ps(`${WIN} [void][T.K]::SetProcessDPIAware(); $h=[T.K]::FindWindow([NullString]::Value,'HandGlide'); $r=New-Object T.K+R; [void][T.K]::GetWindowRect($h,[ref]$r); Add-Type -AssemblyName System.Windows.Forms; @{v=[T.K]::IsWindowVisible($h); left=$r.L; right=$r.Rt; top=$r.T; screen=[System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width} | ConvertTo-Json -Compress`));

const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

try {
  const tab = await connect(9335, () => true);
  appProc = spawn(path.join(root, "node_modules", "electron", "dist", "electron.exe"), [root, "--remote-debugging-port=9333", `--user-data-dir=${path.join(work, "profile")}`, "--use-fake-device-for-media-stream"], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, HANDGLIDE_ONLY_PID: String(chrome.pid), HANDGLIDE_TEST_BROWSER: `${CHROME}|${profile}`, HANDGLIDE_DEBUG: "1" },
  });
  let log = "";
  appProc.stdout.on("data", (d) => ((log += d), fs.appendFileSync(path.join(work, "app.log"), d)));
  const bar = await connect(9333, (u) => u.endsWith("bar.html"));
  const words = await connect(9333, (u) => u.endsWith("overlay.html"));
  // spoken replies are counted, not heard
  await bar.run(`window.spoken = 0; AudioBufferSourceNode.prototype.start = function () { spoken++; }`);
  await sleep(2000);
  const state = () => bar.run(`document.body.dataset.state || "idle"`);
  const send = (text) => bar.run(`(() => { const i = document.getElementById("text"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); })()`);
  const show = async (url) => { await tab.call("Page.bringToFront", {}); await tab.call("Page.navigate", { url }); await sleep(2000); log = ""; await words.run(`document.getElementById("lines").replaceChildren()`); };
  const finished = async (ms = 60000) => {
    let idle = 0;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
      const s = await state();
      if (s === "paused") throw new Error("you used the mouse, so the test stopped");
      if (s === "asking") await bar.run(`document.getElementById("no").click()`);
      if ((idle = s === "idle" ? idle + 1 : 0) >= 10) return true;
    }
    await bar.run(`document.getElementById("stop").click()`);
    return false;
  };
  const said = () => words.run(`document.getElementById("lines").textContent`);
  const acted = () => (log.match(/^(click|type_text|press_key|drag|scroll) \{.*-> \{"ok":true/gm) ?? []).length;
  const want = (n) => !only || only.includes(n);

  if (want("bar")) {
    const w = barWindow();
    check("bar opens at the top centre", w.v && w.top < 60 && Math.abs((w.left + w.right) / 2 - w.screen / 2) < 40, JSON.stringify(w));
    const width = () => { const b = barWindow(); return b.right - b.left; };
    await bar.run(`document.getElementById("hide").click()`);
    await sleep(700);
    const small = width();
    shortcut();
    await sleep(900);
    check("shrinks to the floating logo, and the shortcut opens it", small < 120 && width() > 600, `${small} -> ${width()} px`);
    await sleep(8000);
    check("settles into the logo by itself when idle", width() < 120, `${width()} px`);
  }
  if (want("mic")) {
    const key = () => bar.run(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true }))`);
    await key(); await sleep(3000);
    const on = await bar.run(`document.getElementById("mic").classList.contains("on")`);
    await key(); await sleep(1500);
    check("Ctrl+D switches voice on and off", on && !(await bar.run(`document.getElementById("mic").classList.contains("on")`)));
    await finished(15000);
  }
  if (want("where")) {
    await show(plain);
    await send("Where is the dark mode switch? Do not change anything.");
    await finished();
    const answer = await said();
    check("tells where something is without touching it", acted() === 0 && /right/i.test(answer) && !(await tab.run("window.pressed")), answer);
    check("custom instructions are followed", /gliding/i.test(answer));
  }
  // where the pointer goes is in real pixels; the pages count in scaled ones
  const clickAt = (x, y) => ps(`${WIN} [void][T.K]::SetProcessDPIAware(); Add-Type -AssemblyName System.Windows.Forms; foreach($d in 6,3,0){ [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point((${Math.round(x)}+$d),${Math.round(y)}); Add-Type -Namespace T -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);' -ErrorAction SilentlyContinue; [T.M]::mouse_event(1,1,0,0,[UIntPtr]::Zero); [T.M]::mouse_event(1,-1,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 200 }; [T.M]::mouse_event(2,0,0,0,[UIntPtr]::Zero); [T.M]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`);
  const marks = () => words.run(`[...document.querySelectorAll(".mark")].map(m => { const p = m.querySelector("path"); const r = p ? p.getBBox() : m.querySelector("section, p").getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, text: m.textContent }; })`);
  const removeByX = async () => {
    const b = await words.run(`(() => { const r = document.querySelector(".mark button").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, k: devicePixelRatio }; })()`);
    await words.run(`window.seen = { move: 0, click: 0 }; addEventListener("mousemove", () => seen.move++); addEventListener("click", () => seen.click++)`);
    clickAt(b.x * b.k, b.y * b.k);
    console.log("  X at", JSON.stringify(b), await words.run(`JSON.stringify([seen, innerWidth, innerHeight, screenX, screenY])`));
    await sleep(700);
  };
  if (want("draw")) {
    await show(plain);
    await send("Show me where the dark mode switch is.");
    await finished();
    const found = await marks();
    const button = await tab.run(`(() => { const r = document.querySelector("button").getBoundingClientRect(); return { x: screenX + (outerWidth - innerWidth) / 2 + r.x + r.width / 2, y: screenY + outerHeight - innerHeight + r.y + r.height / 2 }; })()`);
    const on = found.find((m) => button.x > m.x && button.x < m.x + m.w && button.y > m.y && button.y < m.y + m.h);
    check("draws round the control it is asked about, without clicking it", !!on && acted() === 0 && !(await tab.run("window.pressed")), JSON.stringify({ button, found }));
    if (found.length) {
      await removeByX();
      check("the X removes a drawing, and the click goes no further", (await marks()).length === found.length - 1 && !(await tab.run("window.pressed")));
    }
    await send("Show me where the dark mode switch is, again.");
    await finished();
    const before = (await marks()).length;
    await send("Clear the drawings.");
    await finished();
    check("clears drawings when asked", before > 0 && (await marks()).length === 0, `${before} before`);
  }
  if (want("flow")) {
    await show(plain);
    await send("Explain how a neural network learns, as a flowchart on my screen.");
    await finished();
    const found = await marks();
    check("explains a concept as a flowchart", found.length === 1 && acted() === 0, found[0]?.text.slice(0, 200));
    await sleep(5000);
    const shot = await words.call("Page.captureScreenshot", {});
    if (shot?.data) fs.writeFileSync(path.join(work, "flow.png"), Buffer.from(shot.data, "base64"));
    await words.run(`document.querySelectorAll(".mark button").forEach(b => b.click())`);
  }
  if (want("camera")) {
    await show(plain);
    await bar.run(`window.allowed = setInterval(() => { if (document.body.dataset.state === "asking") { document.getElementById("yes").click(); clearInterval(window.allowed); } }, 300)`);
    await send("Play rock paper scissors with me, one round.");
    let preview = false;
    for (let i = 0; i < 60 && !preview; i++, await sleep(500)) preview = await words.run(`!!document.querySelector("#cam video")?.videoWidth`);
    await finished(90000);
    check("camera game: asks, shows its preview, turns off afterwards (fake camera, so no hand)", preview && !(await words.run(`!!document.getElementById("cam")`)), await said());
  }
  if (want("teach")) {
    await show(plain);
    await send("Teach me how to turn on dark mode. Walk me through it so I do it myself.");
    let ring = null;
    for (let i = 0; i < 60 && !ring; i++, await sleep(500)) ring = await words.run(`(() => { const p = document.querySelector(".mark path"); if (!p) return null; const r = p.getBBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, k: devicePixelRatio }; })()`);
    let waiting = "";
    for (let i = 0; i < 40 && !/your turn/i.test(waiting); i++, await sleep(500)) waiting = await bar.run(`document.getElementById("status").textContent`);
    if (ring) clickAt(ring.x * ring.k, ring.y * ring.k);
    await finished(90000);
    check("teaches: draws where to click, waits for your click, then carries on", !!ring && !!(await tab.run("window.pressed")) && /your turn/i.test(waiting) && acted() === 0, `${waiting} | ${await said()}`);
  }
  if (want("follow")) {
    await show(menu);
    await tab.run(`desk.scrollIntoView({ block: "center", behavior: "instant" })`);
    await sleep(500);
    await send("Teach me how to turn on the dark theme here, step by step. I will do each step myself.");
    // where an element of the page is, in real screen pixels
    const spot = (id) => tab.run(`(() => { const r = ${id}.getBoundingClientRect(); if (!r.width) return null; return { x: (screenX + (outerWidth - innerWidth) / 2 + r.x + r.width / 2) * devicePixelRatio, y: (screenY + outerHeight - innerHeight + r.y + r.height / 2) * devicePixelRatio }; })()`);
    const yourTurn = async () => {
      for (let i = 0; i < 80; i++, await sleep(500)) if (/your turn/i.test(await bar.run(`document.getElementById("status").textContent`))) return true;
      return false;
    };
    // is the newest circle round this element?
    const circled = async (id) => {
      const at = await spot(id);
      const k = await words.run("devicePixelRatio");
      const m = (await marks()).at(-1);
      console.log("  circle", JSON.stringify(m && [m.x * k, m.y * k, (m.x + m.w) * k, (m.y + m.h) * k].map(Math.round)), "target", id, JSON.stringify(at), "|", JSON.stringify(m?.text));
      return !!at && !!m && at.x > m.x * k && at.x < (m.x + m.w) * k && at.y > m.y * k && at.y < (m.y + m.h) * k;
    };
    let shots = 0;
    const picture = () => ps(`${WIN} [void][T.K]::SetProcessDPIAware(); Add-Type -AssemblyName System.Drawing; $b=New-Object System.Drawing.Bitmap 1920,1200; $g=[System.Drawing.Graphics]::FromImage($b); $g.CopyFromScreen(0,0,0,0,$b.Size); $s=New-Object System.Drawing.Bitmap $b,960,600; $s.Save('${path.join(work, `step${++shots}.png`)}')`);
    const one = await yourTurn();
    console.log("  step 1:", await said());
    await sleep(1500);
    const blank = await spot("desk");
    ps(`${WIN} [void][T.K]::SetProcessDPIAware(); Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${Math.round(blank.x)},${Math.round(blank.y + 60)}); Add-Type -Namespace T -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);'; [T.M]::mouse_event(8,0,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 90; [T.M]::mouse_event(16,0,0,0,[UIntPtr]::Zero)`);
    await sleep(1500);
    picture();
    const two = await yourTurn();
    console.log("  step 2:", await said());
    await sleep(1500);
    const p = await spot("p");
    const onP = await circled("p");
    console.log("  before clicking Personalise", JSON.stringify(p), "page step", await tab.run("window.step ?? 0"));
    if (p) clickAt(p.x, p.y);
    await sleep(1500);
    picture();
    const three = await yourTurn();
    console.log("  step 3:", await said());
    await sleep(1500);
    const d = await spot("d");
    const onD = await circled("d");
    check("each new circle is on the next thing to click", onP && onD, `${onP} ${onD}`);
    if (d) clickAt(d.x, d.y);
    await finished(60000);
    check("continues by itself after a right-click and each click", one && two && three && (await tab.run("window.step")) === 2 && acted() === 0, `${one} ${two} ${three} step=${await tab.run("window.step")} | ${await said()}`);
  }
  if (want("notes")) {
    await show(plain);
    await send("Draw an arrow pointing at the dark mode button and put a short note next to it saying what it does. Do not click anything.");
    await finished();
    const found = await marks();
    check("draws an arrow with its note", found.length >= 1 && found.some((m) => m.text.replace("×", "").trim()) && acted() === 0, JSON.stringify(found.map((m) => m.text)));
    await words.run(`document.querySelectorAll(".mark button").forEach(b => b.click())`);
  }
  if (want("midstop")) {
    await show(box);
    await send("Click the box, then type the numbers one to ten, one number at a time, as separate steps.");
    for (let i = 0; i < 60 && !acted(); i++) await sleep(300);
    shortcut();
    await sleep(900);
    const at = acted();
    await sleep(4000);
    const w = barWindow();
    check("tapping the shortcut mid-task stops it and shrinks to the logo", acted() === at && at > 0 && w.right - w.left < 120, `${at} actions, ${acted()} after 4 s, ${w.right - w.left} px`);
  }
  if (want("move")) {
    shortcut();
    await sleep(900);
    const before = barWindow();
    // drag the bar by the logo at its left end
    ps(`${WIN} [void][T.K]::SetProcessDPIAware(); Add-Type -AssemblyName System.Windows.Forms; Add-Type -Namespace T -Name M -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e);'; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point(${before.left + 40},${before.top + 45}); Start-Sleep -Milliseconds 200; [T.M]::mouse_event(2,0,0,0,[UIntPtr]::Zero); foreach($i in 1..20){ Start-Sleep -Milliseconds 25; [T.M]::mouse_event(1,-15,6,0,[UIntPtr]::Zero) }; Start-Sleep -Milliseconds 100; [T.M]::mouse_event(4,0,0,0,[UIntPtr]::Zero)`);
    await sleep(600);
    const after = barWindow();
    check("the bar can be dragged", before.left - after.left > 100 && after.top - before.top > 40, `${before.left},${before.top} -> ${after.left},${after.top}`);
  }
  if (want("next")) {
    await show(plain);
    await send("What is this page for?");
    await finished();
    let offered = [];
    for (let i = 0; i < 20 && !offered.length; i++, await sleep(500)) offered = await bar.run(`[...document.querySelectorAll("#next button")].map(b => b.textContent)`);
    check("offers next steps after an answer", offered.length > 0, JSON.stringify(offered));
    check("speaks the reply", (await bar.run("spoken")) > 0, `${await bar.run("spoken")} pieces`);
  }
  if (want("hold")) {
    await show(plain);
    const hold = spawn("powershell", ["-NoProfile", "-Command", chord(3000)]);
    const on = () => bar.run(`document.getElementById("mic").classList.contains("on")`);
    let during = false;
    const gone = new Promise((r) => hold.on("exit", r));
    while (hold.exitCode === null) { during ||= await on(); await sleep(200); }
    await gone;
    await sleep(1200);
    check("holding the shortcut listens, letting go stops", during && !(await on()));
    check("holding never hides the bar", barWindow().v);
    await finished(20000);
  }
  if (want("colour")) {
    await send("Show your replies in yellow from now on.");
    await finished();
    const ink = await words.run(`document.body.style.getPropertyValue("--ink")`);
    check("changes the reply colour when asked", /yellow|#ff|#fd/i.test(ink), ink);
  }
  if (want("nobox")) {
    await show(plain);
    await send("Type the word hello right now, without clicking anything first.");
    await finished();
    check("refuses to type with no text box selected", /no text box is selected|no text box/i.test(log) || acted() === 0, `${await said()} | ${/nothing was typed/.test(log) ? "blocked by the app" : "the model did not try"}`);
  }
  if (want("guard")) {
    // the helper itself, so the block is exercised whatever the model chooses to do
    const type = (text) => JSON.parse(execFileSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "native", "hands.ps1"), "-OwnPid", "0"], { input: JSON.stringify({ op: "type", id: 1, text }) + "\n", encoding: "utf8", env: { ...process.env, HANDGLIDE_ONLY_PID: String(chrome.pid) } }).trim().split("\n").at(-1));
    await show(plain);
    const none = type("lost");
    check("typing is blocked on a page with no text box", !none.ok && /no text box/.test(none.reason), none.reason ?? "it typed");
    await show(box);
    await tab.run("f.focus()");
    const some = type("kept");
    await sleep(500);
    check("typing works in a text box", some.ok && (await tab.run("f.value")) === "kept", some.reason ?? "");
  }
  if (want("drag")) {
    await show(draw);
    await send("Drag from the red dot to the blue dot.");
    await finished();
    const far = await tab.run("window.far");
    check("drags", far > 500, `${far} px`);
  }
  if (want("redirect")) {
    await show(box);
    await send("Click the box and type apple.");
    await sleep(1800);
    await send("Change of plan: the box should say mango instead.");
    await finished();
    const value = await tab.run(`document.getElementById("f").value`);
    check("changes direction mid-task", value.trim().toLowerCase() === "mango", JSON.stringify(value));
  }
  if (want("website")) {
    await show("about:blank");
    await send("Open example.com.");
    await finished();
    check("opens a website", (await list(9335)).some((p) => p.url.includes("example.com")));
  }
  if (want("esc")) {
    await show(box);
    await send("Click the box, then type the numbers one to ten, one number at a time, as separate steps.");
    for (let i = 0; i < 60 && !acted(); i++) await sleep(300);
    escTwice();
    await sleep(600);
    const at = acted();
    const why = await bar.run(`document.getElementById("status").textContent`);
    await sleep(5000);
    check("Esc twice stops it", /Esc twice/.test(why) && acted() === at, `${why}; ${at} actions, ${acted()} after 5 s`);
  }
} catch (e) {
  check("run", false, e.stack);
} finally {
  if (appProc?.exitCode === null) kill(appProc.pid);
  if (chrome.exitCode === null) kill(chrome.pid);
  console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
  process.exit(0);
}
