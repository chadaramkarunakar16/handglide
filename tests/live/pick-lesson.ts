/** Does a model start the lesson in the right place? One call each, on a rendered picture; touches nothing. */
import fs from "node:fs";
import { turnSocket } from "../../src/core/turns.ts";
import { setupMessage } from "../../src/core/protocol.ts";
import { DEFAULTS } from "../../src/core/settings.ts";

const jpeg = fs.readFileSync(process.argv[2]!).toString("base64");
for (const model of process.argv.slice(3)) {
  const out: string[] = [];
  for (let n = 0; n < 3; n++) {
    await new Promise<void>((resolve) => {
      const socket = turnSocket({ provider: "gemini", key: process.env.GEMINI_API_KEY!, model });
      const end = () => (socket.close(), resolve());
      socket.onopen = () => socket.send(JSON.stringify(setupMessage(DEFAULTS)));
      socket.onclose = (_c, why) => (out.push(why), resolve());
      socket.onmessage = (t) => {
        const m = JSON.parse(t);
        if (m.setupComplete) {
          socket.send(JSON.stringify({ realtimeInput: { video: { data: jpeg } } }));
          socket.send(JSON.stringify({ realtimeInput: { text: "Teach me how to turn on the dark theme here, step by step. I will do each step myself." } }));
        }
        const c = m.toolCall?.functionCalls?.[0];
        if (c) (out.push(`${c.name} ${c.args.shape ?? ""} (${c.args.x},${c.args.y}) "${c.args.target ?? ""}" next=${c.args.they_act_next}`), end());
        if (m.serverContent?.outputTranscription) out.push(m.serverContent.outputTranscription.text.slice(0, 80));
        if (m.serverContent?.turnComplete) end();
      };
    });
  }
  console.log(model, "\n  " + out.join("\n  "));
}
process.exit(0);
