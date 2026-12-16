// How often does the model's click land on the control? Run with Electron so images are shrunk exactly as the app does it.
// Nothing is shown or captured.   GEMINI_API_KEY=... electron tests/bench/bench.cjs <dir> <width> <quality> [MEDIA_RESOLUTION_HIGH]
const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const [dir, width, quality, resolution] = process.argv.slice(process.argv.findIndex((a) => a.endsWith("bench.cjs")) + 1);
const key = process.env.GEMINI_API_KEY;
const click = { name: "click", behavior: "BLOCKING", description: "Click a point on the screen.", parameters: { type: "OBJECT", properties: { x: { type: "INTEGER", description: "0 to 1000 across" }, y: { type: "INTEGER", description: "0 to 1000 down" } }, required: ["x", "y"] } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function run(c, jpeg) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${key}`);
    ws.binaryType = "arraybuffer";
    let asked = 0;
    const done = (r) => { clearTimeout(timer); ws.close(); resolve(r); };
    const timer = setTimeout(() => done({ error: "timeout" }), 20000);
    const send = (o) => ws.send(JSON.stringify(o));
    ws.onopen = () => send({ setup: { model: "models/gemini-4-live", generationConfig: { responseModalities: ["AUDIO"], ...(resolution ? { mediaResolution: resolution } : {}) }, systemInstruction: { parts: [{ text: "You operate the user's computer. When asked to click something, call click immediately and say nothing." }] }, tools: [{ functionDeclarations: [click] }] } });
    ws.onmessage = async (e) => {
      const m = JSON.parse(Buffer.from(e.data).toString("utf8"));
      if (m.setupComplete) {
        for (let i = 0; i < 2; i++) { send({ realtimeInput: { video: { data: jpeg.toString("base64"), mimeType: "image/jpeg" } } }); await sleep(600); }
        asked = performance.now();
        send({ realtimeInput: { text: c.command } });
      }
      const fc = m.toolCall?.functionCalls?.[0];
      if (fc) done({ args: fc.args, ms: performance.now() - asked });
    };
    ws.onclose = (e) => done({ error: `closed ${e.code} ${e.reason}` });
  });
}

app.whenReady().then(async () => {
  const cases = JSON.parse(fs.readFileSync(path.join(dir, "cases.json"), "utf8").replace(/^﻿/, ""));
  let hit = 0;
  const times = [];
  const misses = [];
  for (const c of cases) {
    const img = nativeImage.createFromPath(path.join(dir, c.image));
    const small = Number(width) < img.getSize().width ? img.resize({ width: Number(width), quality: "best" }) : img;
    const r = await run(c, small.toJPEG(Number(quality)));
    if (r.error) { misses.push(`${c.command} ${r.error}`); if (/closed/.test(r.error)) break; continue; }
    times.push(r.ms);
    const x = (r.args.x / 1000) * 1920, y = (r.args.y / 1000) * 1200;
    const [bx, by, bw, bh] = c.box;
    if (x >= bx && x <= bx + bw && y >= by && y <= by + bh) hit++;
    else misses.push(`${c.command} off by ${Math.round(x - bx - bw / 2)},${Math.round(y - by - bh / 2)}`);
  }
  times.sort((a, b) => a - b);
  console.log(`width ${width} q${quality} ${resolution || "default"}: ${hit}/${cases.length} hit, median ${Math.round(times[times.length >> 1])} ms`);
  console.log(misses.join("\n"));
  app.quit();
});
