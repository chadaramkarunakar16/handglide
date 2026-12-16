import test from "node:test";
import assert from "node:assert/strict";
import { jsonSchema, lightJson, MODELS, type Provider } from "../src/core/providers.ts";
import { launch } from "../src/core/browsers.ts";
import { parseAction } from "../src/core/actions.ts";
import { turnSocket } from "../src/core/turns.ts";
import { setupMessage } from "../src/core/protocol.ts";
import { DEFAULTS, mergeSettings } from "../src/core/settings.ts";

/** What each service answers: first a tool call, then words. */
const ANSWERS: Record<string, unknown[]> = {
  openai: [
    { output: [{ type: "reasoning", id: "r1", encrypted_content: "x" }, { type: "function_call", call_id: "c1", name: "click", arguments: '{"x":1,"y":2}' }] },
    { output: [{ type: "message", content: [{ type: "output_text", text: "Done." }] }] },
  ],
  anthropic: [
    { stop_reason: "tool_use", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "tool_use", id: "c1", name: "click", input: { x: 1, y: 2 } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "Done." }] },
  ],
  openrouter: [
    { choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "click", arguments: '{"x":1,"y":2}' } }] } }] },
    { choices: [{ message: { role: "assistant", content: "Done." } }] },
  ],
};

const tick = () => new Promise((r) => setTimeout(r, 20));

function fake(answers: unknown[], status = 200) {
  const sent: any[] = [];
  const fetcher = (async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers, body: JSON.parse(String(init.body)) });
    return new Response(JSON.stringify(status === 200 ? answers.shift() : { error: { message: "bad key" } }), { status });
  }) as unknown as typeof fetch;
  return { sent, fetcher };
}

function open(provider: Provider, fetcher: typeof fetch) {
  const socket = turnSocket({ provider, key: "test-key" }, fetcher);
  const got: any[] = [];
  const closed: string[] = [];
  socket.onmessage = (t) => got.push(JSON.parse(t));
  socket.onclose = (_c, why) => closed.push(why);
  socket.onopen = () => socket.send(JSON.stringify(setupMessage(DEFAULTS)));
  return { socket, got, closed, input: (realtimeInput: unknown) => socket.send(JSON.stringify({ realtimeInput })) };
}

for (const provider of ["openai", "anthropic", "openrouter"] as const) {
  test(`${provider}: words and a picture go in, a tool call and then the answer come out`, async () => {
    const { sent, fetcher } = fake(structuredClone(ANSWERS[provider]!));
    const s = open(provider, fetcher);
    await tick();
    assert.ok(s.got[0].setupComplete);
    s.input({ video: { data: "AAAA" } });
    s.input({ text: "click save" });
    await tick();
    assert.deepEqual(s.got.at(-1).toolCall.functionCalls, [{ id: "c1", name: "click", args: { x: 1, y: 2 } }]);
    s.socket.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: "c1", name: "click", response: { result: "clicked" } }] } }));
    await tick();
    assert.equal(s.got.at(-2).serverContent.outputTranscription.text, "Done.");
    assert.equal(s.got.at(-1).serverContent.turnComplete, true);
    assert.equal(sent[0].body.model, MODELS[provider].act);
    const second = JSON.stringify(sent[1].body);
    // the result is tied back to its call, and the screen goes with it
    assert.match(second, { openai: /"function_call_output","call_id":"c1"/, anthropic: /"tool_result","tool_use_id":"c1"/, openrouter: /"role":"tool","tool_call_id":"c1"/ }[provider]);
    assert.match(second, /AAAA/);
    assert.ok(!JSON.stringify(sent.map((r) => r.body)).includes("test-key"));
    s.socket.close();
  });
}

test("a new request while a call is open answers it first, so the history stays valid", async () => {
  const { sent, fetcher } = fake(structuredClone(ANSWERS.anthropic!));
  const s = open("anthropic", fetcher);
  await tick();
  s.input({ text: "one" });
  await tick();
  s.input({ text: "two" });
  await tick();
  const roles = sent[1].body.messages.map((m: any) => m.role);
  assert.deepEqual(roles, ["user", "assistant", "user", "user"]);
  assert.match(JSON.stringify(sent[1].body.messages[2]), /cancelled by a new request/);
});

test("a refused key closes the conversation with a reason the app can explain", async () => {
  const { fetcher } = fake([], 401);
  const s = open("openrouter", fetcher);
  await tick();
  s.input({ text: "hi" });
  await tick();
  assert.match(s.closed[0]!, /api key/);
});

test("light questions go to the cheap model in each provider's own shape", async () => {
  const request = { contents: [{ parts: [{ text: "which?" }, { inlineData: { mimeType: "image/jpeg", data: "AAAA" } }] }], generationConfig: { responseSchema: { type: "OBJECT", properties: { hand: { type: "STRING", enum: ["rock"] } }, required: ["hand"] } } };
  const reply = {
    openai: { output: [{ type: "message", content: [{ text: '{"hand":"rock"}' }] }] },
    anthropic: { content: [{ type: "text", text: '{"hand":"rock"}' }] },
    openrouter: { choices: [{ message: { content: '{"hand":"rock"}' } }] },
  };
  for (const provider of ["openai", "anthropic", "openrouter"] as const) {
    const { sent, fetcher } = fake([reply[provider]]);
    assert.deepEqual(await lightJson({ provider, key: "k" }, request, fetcher), { hand: "rock" });
    assert.equal(sent[0].body.model, MODELS[provider].light);
  }
  assert.deepEqual(jsonSchema(request.generationConfig.responseSchema), { type: "object", properties: { hand: { type: "string", enum: ["rock"] } }, required: ["hand"], additionalProperties: false });
});

test("the provider chosen in settings is kept, and nonsense is not", () => {
  const s = mergeSettings(DEFAULTS, { provider: "anthropic", otherModel: "claude-haiku-5-5" });
  assert.deepEqual([s.provider, s.otherModel, s.model], ["anthropic", "claude-haiku-5-5", DEFAULTS.model]);
  assert.equal(mergeSettings(DEFAULTS, { provider: "acme", otherModel: "a b;" }).provider, "gemini");
});

test("a guest window gets its own empty profile; the user's browser gets only the address", () => {
  const env = { ProgramFiles: "C:/P" };
  const has = (p: string) => p.endsWith("chrome.exe") || p.endsWith("msedge.exe");
  const guest = launch("", true, "https://a.example/", "D:/g", env, has)!;
  assert.equal(guest.name, "chrome");
  assert.deepEqual([guest.args[0], guest.args[1], guest.args.at(-1)], ["--user-data-dir=D:/g", "--guest", "https://a.example/"]);
  assert.deepEqual(launch("edge", false, "https://a.example/", "D:/g", env, has)!.args, ["https://a.example/"]);
  assert.equal(launch("brave", false, "https://a.example/", "D:/g", env, has), null);
  const parsed = parseAction("open_url", { url: "a.example", where: "mine", browser: "firefox" }, { left: 0, top: 0, width: 10, height: 10 });
  assert.deepEqual(parsed, { ok: true, action: { kind: "open_url", url: "https://a.example/", where: "mine", browser: "firefox" } });
});
