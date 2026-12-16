/** Which cheap model clicks accurately enough? A handful of calls on a drawn screen; touches nothing on this computer. */
import fs from "node:fs";
import { turnSocket } from "../../src/core/turns.ts";
import { setupMessage } from "../../src/core/protocol.ts";
import { DEFAULTS } from "../../src/core/settings.ts";

const jpeg = fs.readFileSync(process.argv[2]!).toString("base64");
const names = ["File", "Edit", "View", "Insert", "Export PDF", "Share", "Undo", "Save draft", "Settings", "Help", "Delete row", "Zoom"];
const wanted = ["Export PDF", "Undo", "Help", "Zoom", "Edit", "Settings"];

function trial(model: string, name: string): Promise<{ hit: boolean; done: boolean; ms: number; why: string }> {
  const i = names.indexOf(name);
  const x = 120 + (i % 4) * 430, y = 200 + Math.floor(i / 4) * 360;
  const socket = turnSocket({ provider: "gemini", key: process.env.GEMINI_API_KEY!, model });
  const started = Date.now();
  let hit = false, ms = 0;
  return new Promise((resolve) => {
    const end = (done: boolean, why = "") => (socket.close(), resolve({ hit, done, ms, why }));
    socket.onopen = () => socket.send(JSON.stringify(setupMessage(DEFAULTS)));
    socket.onclose = (_c, why) => end(false, why);
    socket.onmessage = (t) => {
      const m = JSON.parse(t);
      if (m.setupComplete) {
        socket.send(JSON.stringify({ realtimeInput: { video: { data: jpeg } } }));
        socket.send(JSON.stringify({ realtimeInput: { text: `Click the ${name} button.` } }));
      }
      for (const c of m.toolCall?.functionCalls ?? []) {
        const px = (c.args.x / 1000) * 1920, py = (c.args.y / 1000) * 1200;
        if (c.name === "click" && !ms) {
          ms = Date.now() - started;
          hit = px >= x && px <= x + 120 && py >= y && py <= y + 34;
        }
        // the second turn must be accepted too
        socket.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: c.id, name: c.name, response: { result: "done, the button was pressed" } }] } }));
      }
      if (m.serverContent?.turnComplete) end(true);
    };
  });
}

for (const model of process.argv.slice(3)) {
  const r = [];
  for (const name of wanted) r.push(await trial(model, name));
  console.log(model.padEnd(24), `${r.filter((t) => t.hit).length}/${r.length} on target, ${r.filter((t) => t.done).length}/${r.length} finished, ${Math.round(r.reduce((a, t) => a + t.ms, 0) / r.length)} ms`, r.find((t) => t.why)?.why ?? "");
}
process.exit(0);
