// Runs the real app against the full-screen test window and drives its bar. Uses your screen and mouse for about a minute.
//   GEMINI_API_KEY=... node tests/live/e2e.mjs <workdir> [spoken.wav]
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = path.resolve(process.argv[2]);
const wav = process.argv[3] && path.resolve(process.argv[3]);
fs.mkdirSync(work, { recursive: true });
const log = path.join(work, "window.log");
fs.rmSync(log, { force: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "");

const windowProc = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(root, "tests", "live", "window.ps1"), "-Log", log, "-Seconds", "300"], { stdio: "inherit" });
const electron = path.join(root, "node_modules", "electron", "dist", "electron.exe");
const flags = ["--remote-debugging-port=9333", `--user-data-dir=${path.join(work, "profile")}`];
// the sandbox stops the fake microphone reading its file, which gives silence
if (wav) flags.push("--no-sandbox", "--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`);
let appProc;
const kill = (p) => { if (p?.pid && p.exitCode === null) { try { execFileSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} } };
// if the window goes away, the app must not be left looking at the real screen
windowProc.on("exit", () => kill(appProc));

async function page(name) {
  for (let i = 0; i < 100; i++) {
    const list = await fetch("http://127.0.0.1:9333/json").then((r) => r.json()).catch(() => []);
    const hit = list.find((p) => p.url.endsWith(name));
    if (hit) {
      const ws = new WebSocket(hit.webSocketDebuggerUrl);
      await new Promise((r) => (ws.onopen = r));
      let id = 0;
      const waiting = new Map();
      ws.onmessage = (e) => {
        const m = JSON.parse(e.data);
        waiting.get(m.id)?.(m.result);
      };
      const call = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
      return { call, run: async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value };
    }
    await sleep(200);
  }
  throw new Error(`${name} did not open`);
}

const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`);
};

try {
  for (let i = 0; i < 100 && !read().includes("ready"); i++) await sleep(100);
  appProc = spawn(electron, [root, ...flags], { stdio: "inherit", env: { ...process.env, HANDGLIDE_ONLY_PID: String(windowProc.pid), HANDGLIDE_DEBUG: "1" } });
  const bar = await page("bar.html");
  await sleep(1500);
  const state = () => bar.run(`document.body.dataset.state || "idle"`);
  const status = () => bar.run(`document.getElementById("status").textContent`);
  const send = (text) => bar.run(`(() => { const i = document.getElementById("text"); i.value = ${JSON.stringify(text)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); })()`);
  const ask = async (text) => {
    if (windowProc.exitCode !== null) throw new Error("the test window is gone");
    if ((await state()) === "paused") throw new Error("you used the mouse, so the test stopped");
    await send(text);
  };
  /** Waits until the condition holds or the time runs out, printing each new status line. */
  let last = "";
  let expectPause = false;
  const until = async (ms, done) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
      const s = `${await state()} ${await status()}`;
      if (s !== last) console.log(`  · ${(last = s)}`);
      if (!expectPause && s.startsWith("paused")) throw new Error("you used the mouse, so the test stopped");
      if (await done()) return true;
    }
    return false;
  };

  if (wav) {
    const t0 = Date.now();
    await bar.run(`document.getElementById("mic").click()`);
    check("spoken command clicks Export", await until(20000, () => read().includes("clicked Export")), `${Date.now() - t0} ms from mic on`);
    await bar.run(`document.getElementById("stop").click()`);
  } else {
    // take the mouse on purpose, as a person would, then hand it back
    expectPause = true;
    await ask("Click the Refresh button.");
    await sleep(300);
    execFileSync("powershell", ["-NoProfile", "-Command", "Add-Type -AssemblyName System.Windows.Forms; $p=[System.Windows.Forms.Cursor]::Position; [System.Windows.Forms.Cursor]::Position = New-Object System.Drawing.Point ($p.X + 90), ($p.Y + 90)"]);
    check("taking the mouse pauses", await until(20000, async () => (await state()) === "paused") && !read().includes("clicked Refresh"));
    await bar.run(`document.getElementById("yes").click()`);
    expectPause = false;
    check("Resume carries on", await until(30000, () => read().includes("clicked Refresh")));
    await until(10000, async () => (await state()) === "idle");
    fs.writeFileSync(log, "ready\r\n");

    let t0 = Date.now();
    await ask("Click the Export button, then click in the Name box and type hello world.");
    check("click then type", await until(30000, () => read().includes("clicked Export") && /text hello world/i.test(read())), `${Date.now() - t0} ms`);
    console.log(read().trim());
    await until(10000, async () => (await state()) === "idle");

    await ask("Click the Delete button.");
    check("delete waits for Allow", await until(15000, async () => (await state()) === "asking"));
    const shot = await bar.call("Page.captureScreenshot", {});
    fs.writeFileSync(path.join(work, "bar-asking.png"), Buffer.from(shot.data, "base64"));
    await bar.run(`document.getElementById("no").click()`);
    await until(10000, async () => (await state()) === "idle");
    check("cancel means no click", !read().includes("clicked Delete"));

    await ask("Click the Delete button.");
    await until(15000, async () => (await state()) === "asking");
    if (!(await status()).includes("Delete")) throw new Error("asked about something other than Delete");
    t0 = Date.now();
    await bar.run(`document.getElementById("yes").click()`);
    check("allow means click", await until(10000, () => read().includes("clicked Delete")), `${Date.now() - t0} ms`);
    await until(10000, async () => (await state()) === "idle");

    await ask("Click the Refresh button five times, one after another.");
    await until(15000, () => read().includes("clicked Refresh"));
    await bar.run(`document.getElementById("stop").click()`);
    const count = () => read().split("clicked Refresh").length - 1;
    const at = count();
    await sleep(4000);
    check("Stop stops it", count() === at && at < 5, `${at} clicks before stop, ${count()} after 4 s`);
  }
} catch (e) {
  check("run", false, e.message);
} finally {
  console.log(read().trim());
  // only what this script started
  kill(appProc);
  kill(windowProc);
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
