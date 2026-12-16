// Spike: how fast and how accurately does Gemini Live turn a screen plus a command into a click?
// node live.mjs <text|voice> [model]     Key: GEMINI_API_KEY, or HANDGLIDE_KEY_FILE (json with gemini.apiKey).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const out = process.env.SPIKE_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), "out");
const mode = process.argv[2] === "voice" ? "voice" : "text";
const model = process.argv[3] || "gemini-4-live";
const key = process.env.GEMINI_API_KEY
  || (process.env.HANDGLIDE_KEY_FILE && JSON.parse(fs.readFileSync(process.env.HANDGLIDE_KEY_FILE, "utf8")).gemini?.apiKey);
if (!key) throw new Error("no key: set GEMINI_API_KEY");

const click = {
  name: "click",
  description: "Click a point on the screen. x and y are 0 to 1000 across the width and height of the latest frame.",
  parameters: { type: "OBJECT", properties: { x: { type: "INTEGER" }, y: { type: "INTEGER" } }, required: ["x", "y"] },
};

function open() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${key}`);
    ws.binaryType = "arraybuffer";
    const session = { ws, on: () => {} };
    const timer = setTimeout(() => reject(new Error("setup timeout")), 15000);
    ws.onopen = () => ws.send(JSON.stringify({ setup: {
      model: `models/${model}`,
      generationConfig: { responseModalities: ["AUDIO"] },
      systemInstruction: { parts: [{ text: "You operate the user's computer. You see the screen as video frames. When asked to click something, call the click tool immediately and say nothing." }] },
      tools: [{ functionDeclarations: [click] }],
    } }));
    ws.onmessage = (e) => {
      const msg = JSON.parse(Buffer.from(e.data).toString("utf8"));
      if (msg.setupComplete) { clearTimeout(timer); resolve(session); }
      else session.on(msg);
    };
    ws.onclose = (e) => { clearTimeout(timer); const why = `closed ${e.code} ${e.reason}`; reject(new Error(why)); session.on({ closed: why }); };
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const send = (s, realtimeInput) => s.ws.readyState === 1 && s.ws.send(JSON.stringify({ realtimeInput }));
const pcm = (buf) => ({ audio: { data: buf.toString("base64"), mimeType: "audio/pcm;rate=16000" } });

/** The samples inside a wav file, whatever the header length. */
function wavData(file) {
  const b = fs.readFileSync(file);
  for (let at = 12; at + 8 <= b.length; at += 8 + b.readUInt32LE(at + 4)) {
    if (b.toString("ascii", at, at + 4) === "data") return b.subarray(at + 8, at + 8 + b.readUInt32LE(at + 4));
  }
  throw new Error("no audio in " + file);
}

async function run(c) {
  const t0 = performance.now();
  const s = await open();
  const connect = performance.now() - t0;
  let done = false;
  let spoken = 0; // when the command had been fully given
  const call = new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ error: "no click within 15 s" }), 15000);
    s.on = (msg) => {
      const fc = msg.toolCall?.functionCalls?.[0];
      if (!fc && !msg.closed) return;
      clearTimeout(timer);
      resolve(fc ? { args: fc.args, at: performance.now() } : { error: msg.closed });
    };
  });
  call.then(() => { done = true; });

  send(s, { video: { data: fs.readFileSync(path.join(out, c.image)).toString("base64"), mimeType: "image/jpeg" } });
  if (mode === "text") {
    await sleep(200);
    spoken = performance.now();
    send(s, { text: c.command });
  } else {
    // real time: 100 ms of sound every 100 ms, then silence until the click, as an open mic would
    const data = wavData(path.join(out, c.audio));
    let end = data.length; // trim the synthesiser's trailing silence so timing starts at the last word
    while (end > 2 && Math.abs(data.readInt16LE(end - 2)) < 200) end -= 2;
    for (let at = 0; at < end && !done; at += 3200) { send(s, pcm(data.subarray(at, Math.min(at + 3200, end)))); await sleep(100); }
    spoken = performance.now();
    const quiet = Buffer.alloc(3200);
    while (!done && performance.now() - spoken < 15000) { send(s, pcm(quiet)); await sleep(100); }
  }

  const r = await call;
  s.ws.close(1000);
  if (r.error) return { command: c.command, error: r.error, connect };
  const [bx, by, bw, bh] = c.box;
  const x = (r.args.x / 1000) * 1280, y = (r.args.y / 1000) * 720;
  return { command: c.command, ms: r.at - spoken, connect, got: [Math.round(x), Math.round(y)], args: r.args, box: c.box, hit: x >= bx && x <= bx + bw && y >= by && y <= by + bh };
}

const cases = JSON.parse(fs.readFileSync(path.join(out, "cases.json"), "utf8").replace(/^﻿/, ""));
const results = [];
for (const c of cases) {
  const r = await run(c).catch((e) => ({ command: c.command, error: e.message }));
  results.push(r);
  console.log(r.error ? `FAIL ${r.command} ${r.error}` : `${r.hit ? "hit " : "MISS"} ${Math.round(r.ms)} ms (connect ${Math.round(r.connect)} ms)  ${r.command} got ${r.got} box ${r.box}`);
  if (r.error && /closed 1008|closed 1007|closed 1011|quota|setup timeout/.test(r.error)) break;
}
const times = results.filter((r) => r.ms).map((r) => r.ms).sort((a, b) => a - b);
const summary = {
  model, mode, tried: results.length, clicked: times.length, hit: results.filter((r) => r.hit).length,
  medianMs: times.length ? Math.round(times[Math.floor(times.length / 2)]) : null,
  worstMs: times.length ? Math.round(times.at(-1)) : null,
};
console.log(JSON.stringify(summary));
fs.writeFileSync(path.join(out, `result-${mode}-${model}.json`), JSON.stringify({ summary, results }, null, 1));
process.exit(0);
