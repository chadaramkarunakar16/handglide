/**
 * What another AI app starts as its MCP server: it only carries lines between that app and the running HandGlide, over
 * a pipe on this computer. Run with ELECTRON_RUN_AS_NODE, so no separate Node is needed.
 */
import fs from "node:fs";
import net from "node:net";
import readline from "node:readline";

const OFF = "HandGlide is not running, or connections are switched off in its Settings";
let socket: net.Socket | null = null;
const waiting = new Set<unknown>();

const fail = (id: unknown) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32000, message: OFF } }) + "\n");

/** Read afresh each time, so a restart of HandGlide is picked up. */
function connect(): net.Socket {
  const { pipe, token } = JSON.parse(fs.readFileSync(process.argv[2] ?? "", "utf8")) as { pipe: string; token: string };
  const s = net.connect(pipe);
  s.write(token + "\n");
  const lines = readline.createInterface({ input: s });
  lines.on("error", () => {}); // a dropped pipe is dealt with on close
  lines.on("line", (line) => {
    try {
      waiting.delete(JSON.parse(line).id);
    } catch {
      return;
    }
    process.stdout.write(line + "\n");
  });
  s.on("error", () => {});
  s.on("close", () => {
    socket = null;
    for (const id of waiting) fail(id);
    waiting.clear();
  });
  return s;
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  let id: unknown;
  try {
    id = JSON.parse(line).id;
  } catch {
    return;
  }
  if (id !== undefined) waiting.add(id);
  try {
    socket ??= connect();
    socket.write(line + "\n");
  } catch {
    waiting.delete(id);
    if (id !== undefined) fail(id);
  }
});
process.stdin.on("end", () => process.exit(0));
