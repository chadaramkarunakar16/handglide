// One end-to-end run: a spoken command, the model's answer, one real click in our own test window.
import fs from "node:fs";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const win = path.join(here, "out", "window");
fs.rmSync(win, { recursive: true, force: true });
const child = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", path.join(here, "window.ps1")], { stdio: "inherit" });
const gone = new Promise((r) => child.on("exit", r));
const waitFor = async (file, ms) => {
  for (const end = Date.now() + ms; Date.now() < end; ) {
    if (fs.existsSync(file)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return false;
};
if (!(await waitFor(path.join(win, "shot.jpg"), 20000))) throw new Error("test window did not open");
fs.writeFileSync(path.join(win, "cases.json"), JSON.stringify([
  { image: "shot.jpg", audio: path.join("..", "say4.wav"), command: "Click the Export button.", box: [760, 470, 130, 38] },
]));
execFileSync("node", [path.join(here, "live.mjs"), "voice"], { stdio: "inherit", env: { ...process.env, SPIKE_DIR: win } });
const [r] = JSON.parse(fs.readFileSync(path.join(win, "result-voice-gemini-4-live.json"), "utf8")).results;
if (r.got) fs.writeFileSync(path.join(win, "click.txt"), r.got.join(","));
const landed = await waitFor(path.join(win, "clicked.txt"), 10000);
console.log("button that received the click:", landed ? fs.readFileSync(path.join(win, "clicked.txt"), "utf8") : "none");
await gone;
