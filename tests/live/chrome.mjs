// The real app against real Chrome: its own window with an empty profile, and the app fenced to that window.
// Uses your screen and mouse for about a minute.   GEMINI_API_KEY=... node tests/live/chrome.mjs <workdir>
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const work = path.resolve(process.argv[2]);
fs.mkdirSync(work, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (const n of ["one", "two"]) fs.writeFileSync(path.join(work, `${n}.html`), `<title>Test page ${n}</title><body style="font:40px sans-serif"><h1>Page ${n}</h1>`);
const url = (n) => pathToFileURL(path.join(work, `${n}.html`)).href;

const kill = (p) => { if (p?.pid && p.exitCode === null) { try { execFileSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore" }); } catch {} } };
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [`--user-data-dir=${path.join(work, "chrome-profile")}`, "--no-first-run", "--no-default-browser-check", "--remote-debugging-port=9335", "--start-maximized", url("one")], { stdio: "ignore" });
let appProc;
chrome.on("exit", () => kill(appProc));

async function page(port, match) {
  for (let i = 0; i < 100; i++) {
    const list = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json()).catch(() => []);
    const hit = list.find((p) => p.type === "page" && match(p.url));
    if (hit) {
      const ws = new WebSocket(hit.webSocketDebuggerUrl);
      await new Promise((r) => (ws.onopen = r));
      let id = 0;
      const waiting = new Map();
      ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m.result); };
      const call = (method, params) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })); });
      return { call, run: async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result.value };
    }
    await sleep(200);
  }
  throw new Error("a page did not open");
}

const results = [];
const check = (name, ok, detail = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };

try {
  const tab = await page(9335, (u) => u.endsWith("one.html"));
  // two pages of history, standing on the second of three, so Back, Forward and Reload are all live
  // with a user gesture, or Chrome leaves these out of Back
  const go = (expression) => tab.call("Runtime.evaluate", { expression, userGesture: true });
  for (const n of ["two", "one"]) { await go(`location.href = ${JSON.stringify(url(n))}`); await sleep(700); }
  await go("history.back()");
  await sleep(800);
  appProc = spawn(path.join(root, "node_modules", "electron", "dist", "electron.exe"), [root, "--remote-debugging-port=9333", `--user-data-dir=${path.join(work, "profile")}`], { stdio: "inherit", env: { ...process.env, HANDGLIDE_ONLY_PID: String(chrome.pid), HANDGLIDE_DEBUG: "1" } });
  const bar = await page(9333, (u) => u.endsWith("bar.html"));
  await sleep(1500);
  const state = () => bar.run(`document.body.dataset.state || "idle"`);
  const where = () => tab.run(`location.pathname.split("/").pop() + " " + performance.getEntriesByType("navigation")[0].type + " " + Math.round(performance.timeOrigin)`);
  const run = async (name, command, ok) => {
    if (chrome.exitCode !== null) throw new Error("Chrome is gone");
    const before = await where();
    const started = Date.now();
    await bar.run(`(() => { const i = document.getElementById("text"); i.value = ${JSON.stringify(command)}; i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" })); })()`);
    let after = before, passed = false;
    for (const end = Date.now() + 20000; Date.now() < end && !passed; await sleep(200)) {
      if ((await state()) === "paused") throw new Error("you used the mouse, so the test stopped");
      after = await where();
      passed = await ok(before.split(" "), after.split(" "));
    }
    check(name, passed, `${Date.now() - started} ms (${before.split(" ").slice(0, 2)} -> ${after.split(" ").slice(0, 2)})`);
    for (const end = Date.now() + 10000; Date.now() < end && (await state()) !== "idle"; await sleep(200));
    await sleep(500);
  };
  await run("Refresh reloads the same page", "Click the refresh button.", (b, a) => a[0] === b[0] && a[1] === "reload" && a[2] !== b[2]);
  await run("Back goes back", "Click the back button.", (b, a) => a[0] !== b[0]);
  await run("Forward goes forward", "Click the forward button.", (b, a) => a[0] !== b[0]);
  const tabs = async () => (await fetch("http://127.0.0.1:9335/json").then((r) => r.json())).filter((p) => p.type === "page").length;
  const had = await tabs();
  await run("New tab opens a tab", "Open a new tab.", async () => (await tabs()) === had + 1);
} catch (e) {
  check("run", false, e.message);
} finally {
  // only what this script started
  kill(appProc);
  kill(chrome);
  console.log(`${results.filter(Boolean).length}/${results.length} passed`);
  process.exit(results.every(Boolean) ? 0 : 1);
}
