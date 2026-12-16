/** The pipe other AI apps reach HandGlide through, and the words to paste into them. No Electron in here. */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import readline from "node:readline";
import { handle, type Server } from "../core/mcp.ts";

/** A line longer than this is not a request any app would send. */
const MAX_LINE = 100_000;

export interface Door {
  pipe: string;
  token: string;
}

/** The pipe's name and password, made once and kept in the user's own app folder. */
export function door(file: string): Door {
  try {
    const d = JSON.parse(fs.readFileSync(file, "utf8")) as Door;
    if (/^[0-9a-f]{48}$/.test(d.token) && typeof d.pipe === "string") return d;
  } catch {
    // made below
  }
  const token = randomBytes(24).toString("hex");
  const name = `handglide-${randomBytes(8).toString("hex")}`;
  const d = { pipe: process.platform === "win32" ? `\\\\.\\pipe\\${name}` : `/tmp/${name}.sock`, token };
  fs.writeFileSync(file, JSON.stringify(d), { mode: 0o600 });
  return d;
}

export function listen(d: Door, server: Server): net.Server {
  const open = new Set<net.Socket>();
  const s = net.createServer((socket) => {
    let known = false;
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.on("error", () => {});
    socket.on("data", (chunk) => chunk.length > MAX_LINE && socket.destroy());
    const lines = readline.createInterface({ input: socket });
    lines.on("error", () => {});
    lines.on("line", (line) => {
      if (!known) {
        known = line === d.token;
        if (!known) socket.destroy();
        return;
      }
      void handle(line, server).then((reply) => reply && socket.writable && socket.write(reply + "\n"));
    });
  });
  s.on("error", (e) => console.error("connections", e.message));
  s.listen(d.pipe);
  const close = s.close.bind(s);
  s.close = ((done?: () => void) => {
    for (const socket of open) socket.destroy();
    return close(done);
  }) as typeof s.close;
  return s;
}

/** What to paste into the other app's MCP settings. */
export function setupText(exe: string, bridge: string, doorFile: string): { json: string; claudeCode: string } {
  const entry = { command: exe, args: [bridge, doorFile], env: { ELECTRON_RUN_AS_NODE: "1" } };
  return {
    json: JSON.stringify({ mcpServers: { handglide: entry } }, null, 2),
    claudeCode: `claude mcp add handglide -e ELECTRON_RUN_AS_NODE=1 -- "${exe}" "${bridge}" "${doorFile}"`,
  };
}
