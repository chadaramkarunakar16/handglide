/**
 * The agent speaks to one live connection. Providers without one are dressed up to look the same: pictures and words go
 * in, tool calls and "turn complete" come out, so stopping, confirming and refusing work the same for every key.
 */
import { chat, jsonSchema, transcribe, ApiError, type Chat, type Llm, type Turn } from "./providers.ts";

export interface Socket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((data: string) => void) | null;
  onclose: ((code: number, reason: string) => void) | null;
}

/** A pause this long ends a spoken request (16 kHz, 16 bit: 32 bytes a millisecond). */
const QUIET_BYTES = 32 * 900;
const LOUD = 500;
const MAX_HISTORY = 60;

const loudness = (pcm: Buffer): number => {
  let sum = 0;
  const n = pcm.length >> 1;
  for (let i = 0; i < n; i++) sum += pcm.readInt16LE(i * 2) ** 2;
  return n ? Math.sqrt(sum / n) : 0;
};

export function turnSocket(llm: Llm, fetcher: typeof fetch = fetch): Socket {
  let convo: Chat | null = null;
  let system = "";
  let tools: { name: string; description: string; parameters: Record<string, unknown> }[] = [];
  let picture: string | null = null;
  let waiting = new Map<string, { id: string; name: string; response?: unknown }>();
  /** Goes up whenever the answer in flight stops mattering. */
  let generation = 0;
  let inFlight: AbortController | null = null;
  let closed = false;
  let speech: Buffer[] = [];
  let quiet = 0;

  const socket: Socket = { send, close, onopen: null, onmessage: null, onclose: null };
  const emit = (m: unknown) => !closed && socket.onmessage?.(JSON.stringify(m));
  const fail = (e: unknown) => {
    if (closed) return;
    closed = true;
    const status = e instanceof ApiError ? e.status : 0;
    const why = status === 401 || status === 403 ? "api key not accepted" : status === 429 ? "rate limit" : status === 404 ? "model not found" : (e as Error).message;
    socket.onclose?.(1011, why);
  };
  queueMicrotask(() => socket.onopen?.());

  function close(): void {
    closed = true;
    inFlight?.abort();
  }

  async function run(): Promise<void> {
    const mine = ++generation;
    inFlight?.abort();
    inFlight = new AbortController();
    let turn: Turn;
    try {
      turn = await convo!.run(AbortSignal.any([inFlight.signal, AbortSignal.timeout(40_000)]));
    } catch (e) {
      if (mine === generation) fail(e);
      return;
    }
    if (mine !== generation) return;
    if (turn.text) emit({ serverContent: { outputTranscription: { text: turn.text } } });
    if (!turn.calls.length) return void emit({ serverContent: { turnComplete: true } });
    waiting = new Map(turn.calls.map((c) => [c.id, { id: c.id, name: c.name }]));
    emit({ toolCall: { functionCalls: turn.calls } });
  }

  function say(text: string): void {
    if (!convo || convo.length > MAX_HISTORY) convo = chat(llm, system, tools, fetcher);
    // calls still open must be answered before anything else can be said
    if (waiting.size) convo.results([...waiting.values()].map((w) => ({ ...w, response: w.response ?? { error: "cancelled by a new request" } })), null);
    waiting = new Map();
    convo.user(text, picture);
    void run();
  }

  async function heard(): Promise<void> {
    const pcm = Buffer.concat(speech);
    speech = [];
    quiet = 0;
    // under a third of a second is a click or a cough
    if (pcm.length < 10_000 || llm.provider !== "openai") return;
    try {
      const text = await transcribe(llm.key, pcm, fetcher);
      if (!text || closed) return;
      emit({ serverContent: { inputTranscription: { text } } });
      say(text);
    } catch (e) {
      fail(e);
    }
  }

  function send(data: string): void {
    const m = JSON.parse(data);
    if (m.setup) {
      system = m.setup.systemInstruction.parts[0].text;
      tools = m.setup.tools[0].functionDeclarations.map((f: any) => ({ name: f.name, description: f.description, parameters: jsonSchema(f.parameters) }));
      queueMicrotask(() => emit({ setupComplete: {} }));
      return;
    }
    const input = m.realtimeInput;
    if (input?.video) picture = input.video.data;
    if (input?.text) say(input.text);
    if (input?.audio) {
      const chunk = Buffer.from(input.audio.data, "base64");
      if (loudness(chunk) > LOUD) quiet = 0;
      else if (speech.length) quiet += chunk.length;
      else return; // silence before anything was said
      speech.push(chunk);
      if (quiet >= QUIET_BYTES) void heard();
    }
    if (input?.audioStreamEnd && speech.length) void heard();
    for (const r of m.toolResponse?.functionResponses ?? []) {
      const open = waiting.get(r.id);
      if (!open) continue;
      open.response = r.response;
      picture = r.parts?.[0]?.inlineData?.data ?? picture;
      if ([...waiting.values()].every((w) => w.response !== undefined)) {
        convo!.results([...waiting.values()].map((w) => ({ id: w.id, name: w.name, response: w.response })), picture);
        waiting = new Map();
        void run();
      }
    }
  }

  return socket;
}
