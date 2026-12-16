/**
 * Who the user's key belongs to, and which model does which job. The cheapest model that does a job well gets it:
 * one to act (it has to see and click accurately) and a light one for judging, suggesting and reading a hand.
 */
export const PROVIDERS = ["gemini", "openai", "chatgpt", "claude", "anthropic", "openrouter"] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface Llm {
  provider: Provider;
  key: string;
  /** Overrides the acting model when set. */
  model?: string;
  /** ChatGPT only: the sign-in token, renewed when it is about to run out. Takes the place of `key`. */
  token?: () => Promise<string>;
  /** Claude subscription only: one question answered by the user's own Claude Code. Takes the place of `key`. */
  cli?: (prompt: string, web: boolean) => Promise<string>;
}

export const MODELS: Record<Provider, { name: string; act: string; typed?: string; light: string; env: string; voice: boolean; keys: string }> = {
  gemini: { name: "Google Gemini", act: "gemini-4-live", typed: "gemini-3.5-flash-lite", light: "gemini-flash-lite-latest", env: "GEMINI_API_KEY", voice: true, keys: "aistudio.google.com/apikey" },
  openai: { name: "OpenAI", act: "gpt-6-luna", light: "gpt-6-luna", env: "OPENAI_API_KEY", voice: true, keys: "platform.openai.com/api-keys" },
  // the model is picked from the signed-in account's own list
  chatgpt: { name: "your ChatGPT plan", act: "gpt-6-luna", light: "gpt-6-luna", env: "", voice: false, keys: "" },
  claude: { name: "your Claude subscription", act: "sonnet", light: "haiku", env: "", voice: false, keys: "" },
  anthropic: { name: "Anthropic", act: "claude-haiku-5-5", light: "claude-haiku-5-5", env: "ANTHROPIC_API_KEY", voice: false, keys: "platform.claude.com" },
  openrouter: { name: "OpenRouter", act: "google/gemini-3.5-flash-lite", light: "openai/gpt-6-luna", env: "OPENROUTER_API_KEY", voice: false, keys: "openrouter.ai/keys" },
};

export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}
export interface Call {
  id: string;
  name: string;
  args: Record<string, unknown>;
}
export interface Turn {
  text: string;
  calls: Call[];
}
/** One conversation. `user` and `results` add to it, `run` asks the model what comes next. */
export interface Chat {
  user(text: string, jpeg: string | null): void;
  results(results: { id: string; name: string; response: unknown }[], jpeg: string | null): void;
  run(signal?: AbortSignal): Promise<Turn>;
  readonly length: number;
}

/** The tools are written once, the way Gemini takes them; the others want ordinary JSON Schema. */
export function jsonSchema(s: unknown): any {
  if (Array.isArray(s)) return s.map(jsonSchema);
  if (!s || typeof s !== "object") return s;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(s as Record<string, unknown>)) {
    if (k === "type") out[k] = String(v).toLowerCase();
    else if (k === "properties") out[k] = Object.fromEntries(Object.entries(v as object).map(([n, p]) => [n, jsonSchema(p)]));
    else out[k] = k === "enum" || k === "required" ? v : jsonSchema(v);
  }
  if (out.type === "object") out.additionalProperties = false;
  return out;
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function post(url: string, headers: Record<string, string>, body: unknown, fetcher: typeof fetch, signal?: AbortSignal): Promise<any> {
  const r = await fetcher(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: signal ?? AbortSignal.timeout(40_000) });
  if (r.ok) return r.json();
  const why = ((await r.json().catch(() => null)) as any)?.error?.message;
  throw new ApiError(r.status, String(why ?? `the service answered ${r.status}`).slice(0, 200));
}

/**
 * One Responses API request. With a ChatGPT sign-in the rules differ: the answer must be streamed, and the finished
 * items are gathered from the stream.
 */
async function responses(llm: Llm, body: Record<string, any>, fetcher: typeof fetch, signal?: AbortSignal): Promise<any[]> {
  if (llm.provider !== "chatgpt") {
    const j = await post(`${OPENAI}/responses`, bearer(llm.key), body, fetcher, signal);
    return Array.isArray(j.output) ? j.output : [];
  }
  const tools = body.tools as any[] | undefined;
  // plan sign-in takes our own tools only inside a named group; the search tool stays as it is
  const own = tools?.filter((t) => t.type === "function") ?? [];
  const grouped = [...(tools?.filter((t) => t.type !== "function") ?? []), ...(own.length ? [{ type: "namespace", name: "handglide", description: "HandGlide's actions", tools: own }] : [])];
  const r = await fetcher(`${OPENAI}/responses`, { method: "POST", headers: { "content-type": "application/json", ...bearer(await llm.token!()) }, body: JSON.stringify({ ...body, ...(tools ? { tools: grouped } : {}), store: false, stream: true }), signal: signal ?? AbortSignal.timeout(90_000) });
  if (!r.ok) {
    const why = ((await r.json().catch(() => null)) as any)?.error?.message;
    throw new ApiError(r.status, String(why ?? `the service answered ${r.status}`).slice(0, 200));
  }
  const items: any[] = [];
  let done = false;
  for (const line of (await r.text()).split("\n")) {
    if (!line.startsWith("data:")) continue;
    const e = parse(line.slice(5).trim()) as any;
    if (e.type === "response.output_item.done") items.push(e.item);
    else if (e.type === "response.completed") done = true;
    else if (e.type === "response.failed" || e.type === "error") {
      const error = e.response?.error ?? e.error ?? e;
      throw new ApiError(/rate|usage|limit/i.test(`${error.code} ${error.message}`) ? 429 : 502, String(error.message ?? error.code ?? "the request failed").slice(0, 200));
    }
  }
  if (!done) throw new ApiError(502, "the answer was cut off");
  return items;
}

const outputText = (output: any[]): string => output.filter((o) => o.type === "message").flatMap((o) => o.content ?? []).map((c: any) => c.text ?? "").join("").trim();

const parse = (s: unknown): Record<string, unknown> => {
  try {
    const v = typeof s === "string" ? JSON.parse(s || "{}") : s;
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const OPENAI = "https://api.openai.com/v1";
const ANTHROPIC = "https://api.anthropic.com/v1/messages";
const OPENROUTER = "https://openrouter.ai/api/v1/chat/completions";
/** Gemini's ordinary (not live) service, which takes the same shape as OpenRouter. */
const GEMINI_CHAT = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const anthropicHeaders = (key: string) => ({ "x-api-key": key, "anthropic-version": "2023-06-01" });
const dataUrl = (jpeg: string) => `data:image/jpeg;base64,${jpeg}`;

/** OpenAI's Responses API. Nothing is kept on their side: the reasoning travels back and forth with us. */
function openaiChat(llm: Llm, model: string, system: string, tools: ToolSpec[], fetcher: typeof fetch): Chat {
  let input: any[] = [];
  const picture = (jpeg: string) => ({ type: "input_image", image_url: dataUrl(jpeg) });
  // only the two newest pictures are worth paying for again
  const trim = () => {
    let seen = 0;
    for (let i = input.length - 1; i >= 0; i--) {
      const c = input[i].content;
      if (input[i].role === "user" && Array.isArray(c) && c.some((p: any) => p.type === "input_image") && ++seen > 2) input[i] = { role: "user", content: c.filter((p: any) => p.type !== "input_image").concat({ type: "input_text", text: "(older picture removed)" }) };
    }
  };
  return {
    get length() {
      return input.length;
    },
    user(text, jpeg) {
      input.push({ role: "user", content: [{ type: "input_text", text }, ...(jpeg ? [picture(jpeg)] : [])] });
    },
    results(results, jpeg) {
      for (const r of results) input.push({ type: "function_call_output", call_id: r.id, output: JSON.stringify(r.response) });
      if (jpeg) input.push({ role: "user", content: [{ type: "input_text", text: "The screen now:" }, picture(jpeg)] });
    },
    async run(signal) {
      trim();
      const body = { model, instructions: system, input, store: false, include: ["reasoning.encrypted_content"], reasoning: { effort: "low" }, tools: tools.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.parameters, strict: false })) };
      const output = await responses(llm, body, fetcher, signal);
      input = input.concat(output);
      return {
        text: outputText(output),
        calls: output.filter((o) => o.type === "function_call").map((o) => ({ id: String(o.call_id), name: String(o.name), args: parse(o.arguments) })),
      };
    },
  };
}

/** Anthropic's Messages API. The history is only ever added to, which keeps it cached and its thinking valid. */
function anthropicChat(llm: Llm, model: string, system: string, tools: ToolSpec[], fetcher: typeof fetch): Chat {
  const messages: any[] = [];
  const picture = (jpeg: string) => ({ type: "image", source: { type: "base64", media_type: "image/jpeg", data: jpeg } });
  return {
    get length() {
      return messages.length;
    },
    user(text, jpeg) {
      messages.push({ role: "user", content: [...(jpeg ? [picture(jpeg)] : []), { type: "text", text }] });
    },
    results(results, jpeg) {
      const content: any[] = results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: JSON.stringify(r.response) }));
      if (jpeg) content.push({ type: "text", text: "The screen now:" }, picture(jpeg));
      messages.push({ role: "user", content });
    },
    async run(signal) {
      const body = { model, max_tokens: 8000, system, messages, output_config: { effort: "low" }, cache_control: { type: "ephemeral" }, tools: tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters })) };
      // if a safety check turns a request down, the API retries it on another model itself
      const fallback = /^claude-(sonnet-5-5|opus-5|fable-5)/.test(model);
      const j = await post(ANTHROPIC, { ...anthropicHeaders(llm.key), ...(fallback ? { "anthropic-beta": "server-side-fallback-2026-07-01" } : {}) }, { ...body, ...(fallback ? { fallbacks: "default" } : {}) }, fetcher, signal);
      if (j.stop_reason === "refusal") return { text: "I can't help with that one.", calls: [] };
      const content: any[] = Array.isArray(j.content) ? j.content : [];
      messages.push({ role: "assistant", content });
      return {
        text: content.filter((c) => c.type === "text").map((c) => c.text).join("").trim(),
        calls: content.filter((c) => c.type === "tool_use").map((c) => ({ id: String(c.id), name: String(c.name), args: parse(c.input) })),
      };
    },
  };
}

/** OpenRouter and Gemini both offer the chat completions shape. */
function completionsChat(llm: Llm, model: string, system: string, tools: ToolSpec[], fetcher: typeof fetch): Chat {
  const messages: any[] = [{ role: "system", content: system }];
  const picture = (jpeg: string) => ({ type: "image_url", image_url: { url: dataUrl(jpeg) } });
  const trim = () => {
    let seen = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      const c = messages[i].content;
      if (Array.isArray(c) && c.some((p: any) => p.type === "image_url") && ++seen > 2) messages[i] = { ...messages[i], content: c.filter((p: any) => p.type !== "image_url").concat({ type: "text", text: "(older picture removed)" }) };
    }
  };
  return {
    get length() {
      return messages.length - 1;
    },
    user(text, jpeg) {
      messages.push({ role: "user", content: [{ type: "text", text }, ...(jpeg ? [picture(jpeg)] : [])] });
    },
    results(results, jpeg) {
      for (const r of results) messages.push({ role: "tool", tool_call_id: r.id, content: JSON.stringify(r.response) });
      if (jpeg) messages.push({ role: "user", content: [{ type: "text", text: "The screen now:" }, picture(jpeg)] });
    },
    async run(signal) {
      trim();
      const body = { model, messages, tools: tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) };
      const gemini = llm.provider === "gemini";
      const j = await post(gemini ? GEMINI_CHAT : OPENROUTER, bearer(llm.key), gemini ? { ...body, reasoning_effort: "low" } : body, fetcher, signal);
      const m = j.choices?.[0]?.message;
      if (!m) throw new ApiError(502, String(j.error?.message ?? "no answer came back"));
      messages.push(m);
      return {
        text: String(m.content ?? "").trim(),
        calls: (m.tool_calls ?? []).map((c: any) => ({ id: String(c.id), name: String(c.function?.name), args: parse(c.function?.arguments) })),
      };
    },
  };
}

export function chat(llm: Llm, system: string, tools: ToolSpec[], fetcher: typeof fetch = fetch): Chat {
  const model = llm.model || (llm.provider === "gemini" ? MODELS.gemini.typed! : MODELS[llm.provider].act);
  const make = llm.provider === "openai" || llm.provider === "chatgpt" ? openaiChat : llm.provider === "anthropic" ? anthropicChat : completionsChat;
  return make(llm, model, system, tools, fetcher);
}

/** One light question with a JSON answer, asked of a provider other than Gemini. Takes the Gemini request shape. */
export async function lightJson(llm: Llm, request: any, fetcher: typeof fetch = fetch): Promise<Record<string, unknown> | null> {
  const parts: any[] = request.contents?.[0]?.parts ?? [];
  const text = parts.map((p) => p.text ?? "").join("");
  const image = parts.find((p) => p.inlineData)?.inlineData;
  const schema = jsonSchema(request.generationConfig?.responseSchema);
  const model = MODELS[llm.provider].light;
  const url = image ? `data:${image.mimeType};base64,${image.data}` : "";
  try {
    if (llm.provider === "claude") {
      // text only: Claude sees the screen through HandGlide's tools while it works, not here
      if (image) return null;
      const out = await llm.cli!(`${text}\nReply with only a JSON object matching this schema: ${JSON.stringify(schema)}`, false);
      return JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
    }
    if (llm.provider === "openai" || llm.provider === "chatgpt") {
      const body = { model: llm.provider === "chatgpt" && llm.model ? llm.model : model, store: false, reasoning: { effort: "low" }, input: [{ role: "user", content: [{ type: "input_text", text }, ...(image ? [{ type: "input_image", image_url: url }] : [])] }], text: { format: { type: "json_schema", name: "answer", schema, strict: true } } };
      return JSON.parse(outputText(await responses(llm, body, fetcher)));
    }
    if (llm.provider === "anthropic") {
      const content = [...(image ? [{ type: "image", source: { type: "base64", media_type: image.mimeType, data: image.data } }] : []), { type: "text", text }];
      const j = await post(ANTHROPIC, anthropicHeaders(llm.key), { model, max_tokens: 4000, output_config: { effort: "low", format: { type: "json_schema", schema } }, messages: [{ role: "user", content }] }, fetcher);
      return JSON.parse(j.content.filter((c: any) => c.type === "text").map((c: any) => c.text).join(""));
    }
    const content = [{ type: "text", text }, ...(image ? [{ type: "image_url", image_url: { url } }] : [])];
    const j = await post(OPENROUTER, bearer(llm.key), { model, messages: [{ role: "user", content }], response_format: { type: "json_schema", json_schema: { name: "answer", strict: true, schema } } }, fetcher);
    return JSON.parse(j.choices[0].message.content);
  } catch {
    return null;
  }
}

export interface Found {
  notes: string;
  sources: string[];
}

/** One question answered with the provider's own web search. */
export async function research(llm: Llm, question: string, fetcher: typeof fetch = fetch): Promise<Found> {
  const model = MODELS[llm.provider].light;
  const slow = AbortSignal.timeout(90_000);
  const found = (notes: string, urls: unknown[]): Found => ({ notes: notes.trim(), sources: [...new Set(urls.filter((u): u is string => typeof u === "string"))].slice(0, 8) });
  if (llm.provider === "claude") {
    const notes = await llm.cli!(`${question}\nEnd with the full address of every page you used.`, true);
    return found(notes, (notes.match(/https?:\/\/[^\s)\]<>"']+/g) ?? []).map((u) => u.replace(/[.,;:]+$/, "")));
  }
  if (llm.provider === "openai" || llm.provider === "chatgpt") {
    const output = await responses(llm, { model: llm.provider === "chatgpt" && llm.model ? llm.model : model, store: false, tools: [{ type: "web_search" }], input: [{ role: "user", content: [{ type: "input_text", text: question }] }] }, fetcher, slow);
    return found(outputText(output), output.flatMap((o) => o.content ?? []).flatMap((c: any) => c.annotations ?? []).map((a: any) => a.url));
  }
  if (llm.provider === "anthropic") {
    const j = await post(ANTHROPIC, anthropicHeaders(llm.key), { model, max_tokens: 6000, tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 3 }], messages: [{ role: "user", content: question }] }, fetcher, slow);
    const text = (j.content ?? []).filter((c: any) => c.type === "text");
    return found(text.map((c: any) => c.text).join(""), text.flatMap((c: any) => c.citations ?? []).map((c: any) => c.url));
  }
  if (llm.provider === "openrouter") {
    const j = await post(OPENROUTER, bearer(llm.key), { model, plugins: [{ id: "web" }], messages: [{ role: "user", content: question }] }, fetcher, slow);
    const m = j.choices?.[0]?.message;
    return found(String(m?.content ?? ""), (m?.annotations ?? []).map((a: any) => a.url_citation?.url));
  }
  const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { "x-goog-api-key": llm.key }, { contents: [{ parts: [{ text: question }] }], tools: [{ google_search: {} }] }, fetcher, slow);
  const c = j.candidates?.[0];
  // Google hands out redirect links; the user should see where a fact really came from
  const links: unknown[] = (c?.groundingMetadata?.groundingChunks ?? []).slice(0, 8).map((g: any) => g.web?.uri);
  const real = await Promise.all(links.map(async (u) => {
    if (typeof u !== "string" || !u.startsWith("https://vertexaisearch.cloud.google.com/")) return u;
    try {
      return (await fetcher(u, { method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(5000) })).headers.get("location") ?? u;
    } catch {
      return u;
    }
  }));
  return found((c?.content?.parts ?? []).map((p: any) => p.text ?? "").join(""), real);
}

/** OpenAI only: what was said, from 16 kHz 16 bit mono sound. */
export async function transcribe(key: string, pcm: Buffer, fetcher: typeof fetch = fetch): Promise<string> {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  const form = new FormData();
  form.set("model", "gpt-4o-mini-transcribe");
  form.set("file", new Blob([new Uint8Array(Buffer.concat([header, pcm]))], { type: "audio/wav" }), "speech.wav");
  const r = await fetcher(`${OPENAI}/audio/transcriptions`, { method: "POST", headers: bearer(key), body: form, signal: AbortSignal.timeout(30_000) });
  if (!r.ok) throw new ApiError(r.status, "the speech could not be transcribed");
  return String(((await r.json()) as any).text ?? "").trim();
}
