import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { learn } from "../src/core/learn.ts";
import { findSkill, putSkill, readSkills, removeSkill, scored, skillIndex } from "../src/core/skills.ts";
import { signIn, pickModel } from "../src/core/chatgpt.ts";
import { chat } from "../src/core/providers.ts";
import { newer } from "../src/core/update.ts";
import { answerOf, claudeArgs, claudeEnv } from "../src/core/claude.ts";

const skill = { name: "Pivot table", about: "Summarising a sheet", steps: "1. Press alt\n2. Done", tests: ["Make one"], sources: ["https://a.example", "javascript:alert(1)"] };

test("skills are cleaned, replaced by name, scored and removed", () => {
  let all = putSkill([], skill)!;
  all = putSkill(all, { ...skill, about: "Newer" })!;
  assert.equal(all.length, 1);
  assert.deepEqual(all[0]!.sources, ["https://a.example"]);
  assert.equal(all[0]!.steps, "1. Press alt\n2. Done");
  all = scored(scored(all, "pivot TABLE", true), "Pivot table", false);
  assert.deepEqual([all[0]!.tried, all[0]!.passed], [2, 1]);
  assert.match(skillIndex(all), /Pivot table/);
  assert.equal(putSkill(all, { name: "x" }), null);
  assert.deepEqual(removeSkill(all, "pivot table"), []);
  assert.deepEqual(readSkills("junk"), []);
  assert.equal(findSkill(all, "nothing"), undefined);
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test("learning looks it up, writes it down and keeps the sources", async () => {
  const fetcher = (async (_url: string, init: any) =>
    String(init.body).includes("google_search")
      ? json({ candidates: [{ content: { parts: [{ text: "Use Insert." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://docs.example/p" } }] } }] })
      : json({ candidates: [{ content: { parts: [{ text: JSON.stringify({ ...skill, steps: "1. Press alt 2. Done" }) }] } }] })) as typeof fetch;
  const draft = await learn({ provider: "gemini", key: "k" }, "pivot table", "", () => {}, fetcher);
  assert.deepEqual(draft.sources, ["https://docs.example/p"]);
  assert.equal(draft.tried, 0);
  assert.equal(draft.steps, "1. Press alt\n2. Done");
});

test("a ChatGPT plan request is streamed, with our tools in a group", async () => {
  let sent: any;
  const events = [{ type: "response.output_item.done", item: { type: "function_call", call_id: "c1", name: "click", namespace: "handglide", arguments: "{\"x\":1}" } }, { type: "response.completed" }];
  const fetcher = (async (_u: string, init: any) => {
    sent = JSON.parse(init.body);
    assert.equal(init.headers.authorization, "Bearer tok");
    return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""));
  }) as typeof fetch;
  const c = chat({ provider: "chatgpt", key: "", token: async () => "tok" }, "sys", [{ name: "click", description: "d", parameters: {} }], fetcher);
  c.user("hi", null);
  assert.deepEqual((await c.run()).calls, [{ id: "c1", name: "click", args: { x: 1 } }]);
  assert.equal(sent.stream, true);
  assert.equal(sent.tools[0].type, "namespace");
  assert.equal(sent.tools[0].tools[0].name, "click");
});

test("ChatGPT sign-in checks the identity and the permission", async () => {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  let nonce = "";
  let scope = "openid chatgpt.tokens.use.direct";
  const token = () => {
    const body = `${enc({ alg: "RS256", kid: "1" })}.${enc({ iss: "https://auth.openai.com", aud: "oaiapp_1", exp: Date.now() / 1000 + 60, nonce, sub: "s", email: "a@b.c" })}`;
    return `${body}.${sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")}`;
  };
  const fetcher = (async (url: string) =>
    url.endsWith("openid-configuration")
      ? json({ jwks_uri: "https://auth.openai.com/jwks" })
      : url.endsWith("jwks")
        ? json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "1" }] })
        : json({ id_token: token(), access_token: "a", refresh_token: "r", expires_in: 3600, scope })) as typeof fetch;
  const browser = (url: string) => {
    const q = new URL(url).searchParams;
    nonce = q.get("nonce")!;
    assert.equal(q.get("client_id"), "dynamic_agent_client");
    void fetch(`${q.get("redirect_uri")}?code=c&state=wrong`);
    setTimeout(() => void fetch(`${q.get("redirect_uri")}?code=c&client_id=oaiapp_1&state=${q.get("state")}`), 20);
  };
  const account = await signIn("urn:uuid:x", browser, null, fetcher, 5000);
  assert.deepEqual([account.clientId, account.email, account.access], ["oaiapp_1", "a@b.c", "a"]);
  scope = "openid";
  await assert.rejects(signIn("urn:uuid:x", browser, null, fetcher, 5000), /not allowed/);
  assert.equal(pickModel(["gpt-x-sol", "gpt-x-luna"]), "gpt-x-luna");
});

test("only a later release counts as an update", () => {
  assert.ok(newer("v0.2.0", "0.1.0"));
  assert.ok(!newer("v0.1.0", "0.1.0"));
  assert.ok(!newer("v0.1.9", "0.2.0"));
  assert.ok(!newer("junk", "0.1.0"));
});

test("Claude Code is started with nothing of its own switched on, and without any API key", () => {
  const args = claudeArgs({ system: "s", model: "sonnet", mcp: "m.json" });
  assert.equal(args[args.indexOf("--tools") + 1], "");
  assert.equal(args[args.indexOf("--allowedTools") + 1], "mcp__handglide");
  assert.equal(args[args.indexOf("--setting-sources") + 1], "");
  assert.ok(args.includes("--strict-mcp-config"));
  assert.deepEqual(claudeEnv({ ANTHROPIC_API_KEY: "k", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "x", PATH: "p" }), { PATH: "p" });
  assert.equal(answerOf('{"result":" done ","is_error":false}'), "done");
  assert.throws(() => answerOf('{"is_error":true,"result":"Please log in"}'), /\/login/);
  assert.throws(() => answerOf("", "boom"), /boom/);
});
