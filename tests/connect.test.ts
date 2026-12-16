import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { handle, toolsFor, type Level, type Server } from "../src/core/mcp.ts";
import { door, listen, setupText } from "../src/main/connections.ts";

let level: Level = "memory";
const ran: string[] = [];
const server: Server = { level: () => level, version: "1.0.0", run: async (name) => (ran.push(name), { text: `did ${name}` }) };
const ask = async (method: string, params?: unknown) => JSON.parse((await handle(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), server))!);

test("another app is offered only what Settings allows", async () => {
  level = "memory";
  assert.equal((await ask("initialize", { protocolVersion: "2025-06-18" })).result.protocolVersion, "2025-06-18");
  assert.ok((await ask("tools/list")).result.tools.every((t: any) => !["click", "see_screen"].includes(t.name)));
  assert.equal((await ask("tools/call", { name: "click", arguments: {} })).error.code, -32602);
  assert.deepEqual(ran, []);
  level = "control";
  const click = toolsFor(level).find((t) => t.name === "click") as any;
  assert.equal(click.inputSchema.properties.x.type, "integer");
  assert.equal((await ask("tools/call", { name: "see_screen" })).result.content[0].text, "did see_screen");
  level = "off";
  assert.deepEqual((await ask("tools/list")).result.tools, []);
  assert.equal(await handle(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }), server), null);
  assert.equal((await ask("server/discover")).error.code, -32601);
});

test("the bridge carries requests to HandGlide, and a wrong password gets nothing", async (t) => {
  level = "memory";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hg-"));
  const file = path.join(dir, "connect.json");
  const d = door(file);
  assert.deepEqual(door(file), d);
  const open = listen(d, server);
  await new Promise((r) => open.once("listening", r));
  await new Promise((r) => setTimeout(r, 50));
  const bridge = path.join(dir, "bridge.cjs");
  t.after(() => void (open.listening && open.close()));
  // built beside the tests by build.mjs
  fs.copyFileSync(path.resolve("dist-test/bridge.cjs"), bridge);
  const run = (doorFile: string) => {
    const child = spawn(process.execPath, [bridge, doorFile], { stdio: ["pipe", "pipe", "inherit"] });
    t.after(() => child.kill());
    const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    return async (id: number, method: string) => {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method }) + "\n");
      return JSON.parse((await lines.next()).value);
    };
  };
  assert.ok((await run(file)(1, "tools/list")).result.tools.length);
  const wrong = path.join(dir, "wrong.json");
  fs.writeFileSync(wrong, JSON.stringify({ ...d, token: "0".repeat(48) }));
  assert.match((await run(wrong)(2, "tools/list")).error.message, /not running/);
  const send = run(file);
  await send(3, "ping");
  await new Promise<void>((r) => open.close(() => r()));
  assert.match((await send(4, "ping")).error.message, /not running/);
  assert.match(setupText("C:\\a b\\HandGlide.exe", "bridge.js", "connect.json").claudeCode, /-- "C:\\a b\\HandGlide.exe"/);
});
