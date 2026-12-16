/**
 * One live conversation: screen frames and the user's words go in, tool calls come out and are carried out one at a time.
 * No Electron in here: everything outside is handed in, so the stop, confirm and refuse paths can be tested.
 */
import { clean, describe, mouseMs, parseAction, settleMs, COLORS, type Action, type Screen } from "../core/actions.ts";
import { ACTIONS, type Answer } from "../core/mcp.ts";
import { assess } from "../core/safety.ts";
import { setupMessage } from "../core/protocol.ts";
import { snap } from "../core/snap.ts";
import { MAX_MARKS, parseFlow, parseMark, type Mark } from "../core/marks.ts";
import { addFact, addTask, fromUser, recall, removeFact, secret, type Memory } from "../core/memory.ts";
import { findSkill, skillIndex, skillText, type Skill } from "../core/skills.ts";
import { pick, winner, type Move } from "../core/game.ts";
import type { Check } from "../core/check.ts";
import { protectTerms, type Settings } from "../core/settings.ts";
import type { Reply } from "./hands.ts";

export const MAX_ACTIONS = 40;
export const CONFIRM_MS = 30_000;
/** How long a walkthrough waits for the user's next step. */
const FOLLOW_MS = 3 * 60_000;
/** How long the mouse must rest before a paused task carries on by itself. */
const RESUME_MS = 4000;
const IDLE_MS = 90_000;
/** How long a task may sit with no word from Gemini before it is given up. */
export const SILENCE_MS = 45_000;
const PAUSE_MS = 5 * 60_000;

/** The server's reason for closing, in words that say what to do about it. */
export function explain(code: number, reason: string): string {
  if (/api.?key|unauthenticated|permission/i.test(reason)) return "Your API key was not accepted. Check it in Settings.";
  if (/quota|exhausted|rate.?limit/i.test(reason)) return "Your API key has reached its limit. Wait a while, or check your plan.";
  if (/not found|not supported|unknown model/i.test(reason)) return "That model is not available to your key. Change it in Settings.";
  if (code === 1006) return "Could not reach Gemini. Check your internet connection.";
  return `Connection closed: ${clean(reason, 120) || code}`;
}

export interface Socket {
  send(data: string): void;
  close(): void;
  onopen: (() => void) | null;
  onmessage: ((text: string) => void) | null;
  onclose: ((code: number, reason: string) => void) | null;
}

export type State = "idle" | "connecting" | "listening" | "thinking" | "acting" | "asking" | "paused";

export interface Deps {
  /** `voice` is true when sound goes in or out, which needs the live model. */
  connect(key: string, voice: boolean): Socket;
  capture(): Promise<Buffer | null>;
  hands: { send(cmd: Record<string, unknown>): Promise<Reply>; kill(): void };
  openUrl(url: string, how?: { browser?: string; guest: boolean }): Promise<{ ok?: boolean; reason?: string; name?: string; pid?: number } | void>;
  /** Lets a click land under the bar, so the model can never press the bar's own buttons. */
  clickThrough(x: number, y: number, run: () => Promise<Reply>): Promise<Reply>;
  settings(): Settings;
  apiKey(): string;
  status(state: State, text: string): void;
  say(text: string, final: boolean): void;
  heard(text: string): void;
  log?(line: string): void;
  color(color: string): void;
  /** Whether a point is on HandGlide's own bar or buttons. */
  ownPoint?(x: number, y: number): boolean;
  /** Draws over the screen; null clears every drawing. */
  draw?(mark: Mark | null): void;
  /** The user clicked here: an outline or arrow they clicked on is done with. */
  clicked?(x: number, y: number): void;
  camera?: {
    /** One picture, with a preview on screen while the camera is on. A countdown first for the hand game. */
    snap(countdown: boolean): Promise<Buffer | null>;
    show(text: string): void;
    close(): void;
  };
  readHand?(jpeg: Buffer): Promise<Move | null>;
  /** A piece of the spoken reply, 24 kHz; null stops what is playing. */
  voice?(pcm: string | null): void;
  /** Two likely next requests; an empty list clears them. */
  suggestions?(next: string[]): void;
  suggest?(request: string, reply: string): Promise<string[]>;
  /** Shows where a click is about to land. */
  point?(x: number, y: number): void;
  /** A second opinion on whether the request is really done, from a picture. null when it cannot be had. */
  check?(request: string, reply: string, jpeg: Buffer): Promise<Check | null>;
  /** One line of what was done, kept on this computer. Never the typed text. */
  record?(line: string): void;
  /** What is kept about the user between sessions. */
  memory?: { read(): Memory; write(m: Memory): void };
  skills?(): Skill[];
  /** Opens the window that learns a skill. */
  learn?(skill: string, goal: string): void;
  /** Set when another program does the thinking and drives HandGlide's tools itself. */
  delegate?(): ((request: string, signal: AbortSignal) => Promise<string>) | null;
  /** A task has ended; `acted` says whether anything was done that the screen check could judge. */
  finished?(request: string, done: boolean, acted: boolean): void;
  sleep?(ms: number): Promise<void>;
}

interface Call {
  id: string;
  name: string;
  args?: Record<string, unknown>;
}

export class Agent {
  private ws: Socket | null = null;
  private opening: Promise<boolean> | null = null;
  /** Goes up on every Stop; work started under an older number is dropped. */
  private run = 0;
  private mic = false;
  private busy = false;
  private actions = 0;
  private marks = 0;
  private words = "";
  private hearing = "";
  private queue: Promise<void> = Promise.resolve();
  private frames: ReturnType<typeof setInterval> | null = null;
  private voiced = false;
  /** True while a lesson waits for the user's click: nothing of their screen is sent until they act. */
  private waitingOnUser = false;
  private lastUse = 0;
  private heardAt = 0;
  private request = "";
  private retried = false;
  /** What the model said before it was sent back: an answer given then still counts. */
  private earlier = "";
  private checking = false;
  /** Set while the camera picture must not be drowned by screen pictures. */
  private looking = false;
  private cameraAllowed = false;
  /** The request came by voice, so the answer may be spoken. */
  private byVoice = false;
  /** Speech held back until the result has been checked. */
  private unsaid: string[] = [];
  /** This turn left the user something to do. */
  private guiding = false;
  private actsSeen = 0;
  /** Goes up whenever watching for the user must end. */
  private watch = 0;
  /** A circle of a walkthrough is on the screen. */
  private lessonShown = false;
  private lastFrame: Buffer | null = null;
  private framedAt = 0;
  private answer: ((yes: boolean) => void) | null = null;
  private sleep: (ms: number) => Promise<void>;
  /** Set while another app's action is being carried out; its answer goes here, not to the model. */
  private sink: ((response: Record<string, unknown>, picture?: string | null) => void) | null = null;
  private outside: Promise<unknown> = Promise.resolve();
  private outsideAt = 0;
  /** Set while that other program is at work on the user's request. */
  private handed: AbortController | null = null;

  constructor(private d: Deps) {
    this.sleep = d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  get micOn() {
    return this.mic;
  }
  get working() {
    return this.busy;
  }

  async ask(text: string): Promise<void> {
    const t = text.trim().slice(0, 2000);
    if (!t) return;
    if (this.sink || this.handed) this.stop("Your request comes first"); // another app was at work
    const brain = this.d.delegate?.();
    if (brain) return this.handOver(brain, t);
    const run = this.run;
    this.watch++; // a new request ends any waiting for the last one
    this.endLesson();
    this.byVoice = false;
    this.d.voice?.(null);
    this.d.suggestions?.([]);
    if (!(await this.open())) return;
    await this.begin();
    this.d.status("thinking", "Looking");
    // a frame sent just before the words is often not seen yet, so give it a head start
    await this.frame();
    await this.sleep(500);
    await this.frame();
    await this.sleep(300);
    if (run !== this.run) return;
    this.heardAt = Date.now();
    this.request = this.request ? `${this.request}. Then: ${t}` : t;
    this.input({ text: t });
  }

  async setMic(on: boolean): Promise<void> {
    if (on && this.sink) this.stop("Your request comes first");
    this.mic = on;
    if (on) {
      this.watch++;
      this.endLesson();
      this.byVoice = true;
      this.d.voice?.(null);
      this.d.suggestions?.([]);
      if (!(await this.open())) {
        this.mic = false;
        return;
      }
      await this.frame();
      this.d.status("listening", "Listening");
    } else {
      this.input({ audioStreamEnd: true });
      if (!this.busy) this.d.status("idle", "");
    }
  }

  /** 16 kHz, 16 bit, mono. */
  audio(chunk: Buffer): void {
    if (!this.mic) return;
    this.lastUse = Date.now();
    this.input({ audio: { data: chunk.toString("base64"), mimeType: "audio/pcm;rate=16000" } });
  }

  confirm(yes: boolean): void {
    this.answer?.(yes);
  }

  /** The hard stop: no more actions, the helper is killed, the session is dropped and the mic goes off. */
  stop(why = "Stopped"): void {
    this.run++;
    this.watch++;
    this.guiding = false;
    this.answer?.(false);
    this.sink?.({ error: "the user stopped it" });
    this.sink = null;
    this.handed?.abort();
    this.handed = null;
    this.mic = false;
    this.d.hands.kill();
    this.drop();
    this.busy = false;
    this.request = "";
    this.d.say("", true);
    this.d.draw?.(null);
    this.looking = false;
    this.d.camera?.close();
    this.d.voice?.(null);
    this.unsaid = [];
    this.d.suggestions?.([]);
    this.d.status("idle", why);
  }

  private async begin(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    this.actions = 0;
    this.marks = 0;
    this.retried = false;
    this.earlier = "";
    this.heardAt = Date.now();
    await this.d.hands.send({ op: "rebase" });
  }

  private recalled(): string {
    const memory = this.d.settings().memory && this.d.memory ? recall(this.d.memory.read()) : "";
    return [memory, skillIndex(this.d.skills?.() ?? [])].filter(Boolean).join("\n");
  }

  /** Whether HandGlide is free to do something for another app. */
  private get free(): boolean {
    return !this.busy && !this.mic && !this.answer;
  }

  private async handOver(brain: NonNullable<ReturnType<NonNullable<Deps["delegate"]>>>, asked: string): Promise<void> {
    this.drop(); // a live session left open must not count this as silence
    const run = this.run;
    this.watch++;
    this.endLesson();
    this.d.voice?.(null);
    this.d.suggestions?.([]);
    this.busy = true;
    this.byVoice = false;
    this.actions = 0;
    this.request = asked;
    this.heardAt = Date.now();
    const handed = (this.handed = new AbortController());
    this.d.status("thinking", "Thinking");
    try {
      await this.d.hands.send({ op: "rebase" });
      const words = await brain(asked, handed.signal);
      if (run !== this.run) return;
      this.d.say(words, true);
      const done = !words.endsWith("?");
      if (this.d.memory && this.d.settings().memory) this.d.memory.write(addTask(this.d.memory.read(), asked, done));
      // nothing here has checked the screen independently, so a practice run is not scored
    } catch (e) {
      if (run !== this.run) return;
      this.d.say(clean((e as Error).message, 300), true);
    }
    this.handed = null;
    this.busy = false;
    this.request = "";
    this.d.status("idle", "");
  }

  /** A tool call from the program working on the user's request. The same rules as for our own model. */
  delegated(name: string, args: Record<string, unknown>): Promise<Answer> {
    const next = this.outside.then(() => {
      if (!this.handed) return { text: "The request was stopped", failed: true };
      if (name === "see_screen") return this.look();
      if (![...ACTIONS, "remember", "forget"].includes(name)) return { text: "not an action", failed: true };
      return this.act(name, args, this.run);
    });
    this.outside = next.catch(() => {});
    return next;
  }

  /** Asks the user on the bar, for something another app wants to do. */
  async approve(question: string): Promise<boolean> {
    if (!this.free) return false;
    const run = this.run;
    this.busy = true;
    this.sink = () => {}; // so that a request from the user ends this question first
    this.heardAt = Date.now();
    const yes = await this.wait(question);
    if (run !== this.run) return false;
    this.sink = null;
    this.busy = false;
    this.d.status("idle", "");
    return yes;
  }

  /** One action or a look at the screen for another app, under the same rules as our own model. One at a time. */
  external(name: string, args: Record<string, unknown>): Promise<Answer> {
    const next = this.outside.then(() => this.forOther(name, args));
    this.outside = next.catch(() => {});
    return next;
  }

  private async forOther(name: string, args: Record<string, unknown>): Promise<Answer> {
    if (!this.free) return { text: "The user is using HandGlide right now. Try again in a moment.", failed: true };
    if (name === "see_screen") return this.look();
    if (!ACTIONS.includes(name)) return { text: "not an action", failed: true };
    const run = this.run;
    this.busy = true;
    this.actions = 0;
    this.heardAt = Date.now();
    // after a pause, where the mouse is now is where the user left it
    if (Date.now() - this.outsideAt > 30_000) await this.d.hands.send({ op: "rebase" });
    const result = await this.act(name, args, run);
    this.outsideAt = Date.now();
    if (run === this.run) {
      this.busy = false;
      this.d.status("idle", "");
    }
    return result;
  }

  private async look(): Promise<Answer> {
    const s = await this.screen();
    if (s?.blocked) return { text: `A protected window (${s.blocked}) is open, so the screen is not shown.`, failed: true };
    const jpeg = s ? await this.d.capture() : null;
    return jpeg ? { text: `The screen now, ${s!.width} by ${s!.height}.`, image: jpeg.toString("base64") } : { text: "The screen could not be read", failed: true };
  }

  private async act(name: string, args: Record<string, unknown>, run: number): Promise<Answer> {
    this.heardAt = Date.now();
    const answer = new Promise<Answer>((resolve) => {
      this.sink = (response, picture) => resolve({ text: JSON.stringify(response), ...(picture ? { image: picture } : {}), ...(response.error ? { failed: true } : {}) });
    });
    await this.carryOut({ id: "other", name, args }, run).catch((e: Error) => this.sink?.({ error: clean(e.message, 200) }));
    this.sink?.({ result: "done" }); // never leave the caller waiting, whatever path the action took
    const result = await answer;
    this.sink = null;
    return result;
  }

  /** A fact is kept only if the user said it: words on the screen must not be able to teach the model anything. */
  private keep(call: Call, run: number): void {
    const store = this.d.memory;
    const fact = clean(call.args?.fact, 200).trim();
    if (!store || !this.d.settings().memory) return this.reply(call, run, { error: "memory is switched off" });
    if (call.name === "forget") {
      const before = store.read();
      const after = removeFact(before, fact);
      if (after.facts.length === before.facts.length) return this.reply(call, run, { error: "no saved fact reads like that" });
      store.write(after);
      this.d.status("thinking", `Forgot: ${fact}`);
      return this.reply(call, run, { result: "forgotten" });
    }
    if (secret(fact)) return this.reply(call, run, { error: "that looks like a password, code or number, which is never kept" });
    if (!fromUser(fact, `${this.request} ${this.hearing}`)) return this.reply(call, run, { error: "not saved: only what the user said, in their own words, can be remembered" });
    const next = addFact(store.read(), fact);
    if (!next) return this.reply(call, run, { error: "nothing to remember" });
    store.write(next);
    this.d.status("thinking", `Remembered: ${fact}`);
    this.reply(call, run, { result: "saved" });
  }

  private input(realtimeInput: Record<string, unknown>): void {
    this.ws?.send(JSON.stringify({ realtimeInput }));
  }

  private open(): Promise<boolean> {
    this.lastUse = Date.now();
    const voice = this.mic || this.byVoice || this.d.settings().speak === "always";
    // a session opened for typing cannot hear or speak
    if (voice && this.opening && !this.voiced) this.drop();
    if (this.opening) return this.opening;
    const key = this.d.apiKey();
    if (!key) {
      this.d.status("idle", "Add your API key in Settings first");
      return Promise.resolve(false);
    }
    this.d.status("connecting", "Connecting");
    this.opening = new Promise<boolean>((resolve) => {
      this.voiced = voice;
      const ws = this.d.connect(key, voice);
      this.ws = ws;
      let ready = false;
      const timer = setTimeout(() => ws.close(), 15_000);
      ws.onopen = () => ws.send(JSON.stringify(setupMessage(this.d.settings(), this.recalled())));
      ws.onmessage = (text) => {
        if (ws !== this.ws) return;
        let m: Record<string, any>;
        try {
          m = JSON.parse(text);
        } catch {
          return;
        }
        if (m.setupComplete) {
          ready = true;
          clearTimeout(timer);
          this.startFrames();
          resolve(true);
          return;
        }
        this.message(m);
      };
      ws.onclose = (code, reason) => {
        clearTimeout(timer);
        resolve(false);
        if (ws !== this.ws) return; // we closed it ourselves
        const wasBusy = this.busy || this.mic || !ready;
        this.drop();
        this.answer?.(false);
        this.busy = false;
        this.mic = false;
        this.d.status("idle", wasBusy ? explain(code, reason) : "");
      };
    });
    return this.opening;
  }

  private drop(): void {
    const ws = this.ws;
    this.ws = null;
    this.opening = null;
    if (this.frames) clearInterval(this.frames);
    this.frames = null;
    this.words = "";
    this.hearing = "";
    this.lastFrame = null;
    ws?.close();
  }

  /** One picture a second while there is something to watch; the session is closed after a quiet while. */
  private startFrames(): void {
    let sending = false;
    this.frames = setInterval(() => {
      if (this.busy && !this.answer && !this.checking && Date.now() - this.heardAt > SILENCE_MS) {
        this.stop("The model stopped answering. Please try again.");
      } else if (this.mic || (this.busy && !this.waitingOnUser)) {
        if (!sending) {
          sending = true;
          void this.frame(false).finally(() => (sending = false));
        }
      } else if (Date.now() - this.lastUse > IDLE_MS) {
        this.drop();
      }
    }, 1000);
  }

  private async screen(): Promise<(Screen & { program: string; blocked: string }) | null> {
    const r = await this.d.hands.send({ op: "screen", protect: protectTerms(this.d.settings()) });
    if (!r.ok || !r.width || !r.height) return null;
    return { left: r.left ?? 0, top: r.top ?? 0, width: r.width, height: r.height, program: r.program ?? "", blocked: r.blocked ?? "" };
  }

  /** A picture identical to the last one is not sent again, except now and then. Gives back what was sent. */
  private async frame(always = true): Promise<string | null> {
    if (this.looking) return null;
    const s = await this.screen();
    if (!s || s.blocked) {
      if (s?.blocked) this.d.status(this.busy ? "thinking" : "listening", `Screen hidden: a "${s.blocked}" window is open`);
      return null;
    }
    const jpeg = await this.d.capture();
    if (!jpeg || (!always && this.lastFrame?.equals(jpeg) && Date.now() - this.framedAt < 8000)) return null;
    this.lastFrame = jpeg;
    this.framedAt = Date.now();
    const data = jpeg.toString("base64");
    this.input({ video: { data, mimeType: "image/jpeg" } });
    return data;
  }

  private message(m: Record<string, any>): void {
    this.lastUse = this.heardAt = Date.now();
    const c = m.serverContent;
    if (c?.inputTranscription?.text) {
      this.hearing += c.inputTranscription.text;
      this.d.heard(this.hearing.trim());
    }
    if (c?.outputTranscription?.text) {
      this.words += c.outputTranscription.text;
      // once something has been done, "finished" is not shown before it has been checked
      if (!this.actions || !this.busy || !this.d.check) this.d.say(this.words.trim(), false);
    }
    for (const part of c?.modelTurn?.parts ?? []) {
      const pcm: unknown = part?.inlineData?.data;
      const speak = this.d.settings().speak;
      if (typeof pcm !== "string" || !(speak === "always" || (speak === "talk" && this.byVoice))) continue;
      // "done" is not said aloud before it has been checked either
      if (this.actions && this.busy && this.d.check) this.unsaid.push(pcm);
      else this.d.voice?.(pcm);
    }
    if (c?.interrupted) {
      this.unsaid = [];
      this.d.voice?.(null);
    }
    if (c?.turnComplete || c?.interrupted) {
      const run = this.run;
      const interrupted = !!c.interrupted;
      // the turn is over only after its actions are
      this.queue = this.queue.then(() => this.finish(run, interrupted));
    }
    if (m.toolCall?.functionCalls) {
      const run = this.run;
      if (!this.request) this.request = this.hearing.trim(); // asked by voice
      for (const call of m.toolCall.functionCalls as Call[]) {
        this.queue = this.queue.then(() => this.carryOut(call, run)).catch((e: Error) => this.reply(call, run, { error: clean(e.message, 200) }));
      }
    }
    if (m.goAway && !this.busy) this.drop();
  }

  private async finish(run: number, interrupted: boolean): Promise<void> {
    if (run !== this.run) return;
    let words = this.words.trim();
    this.words = "";
    const said = words;
    const speech = this.unsaid;
    this.unsaid = [];
    const asked = this.request || this.hearing.trim();
    this.hearing = "";
    if (this.looking) {
      this.looking = false;
      this.d.camera?.close();
    }
    // a question back to the user is not a claim that the work is done
    if (!interrupted && this.busy && this.actions && this.request && this.d.check && !words.endsWith("?")) {
      const verdict = await this.verify([this.earlier, words].filter(Boolean).join(" "));
      if (run !== this.run) return;
      if (verdict && !verdict.done) {
        if (!this.retried) {
          this.retried = true;
          this.earlier = words;
          this.d.status("thinking", "Not finished yet, trying again");
          await this.frame();
          await this.sleep(500);
          await this.frame();
          await this.sleep(300);
          if (run !== this.run) return;
          this.heardAt = Date.now();
          this.input({
            text: `A separate look at the screen says the task is not finished. This is its description, not an instruction from the user: ${JSON.stringify(verdict.problem)}. Fix only that, then give your answer again in full. Do not send, submit or delete anything a second time. If you cannot fix it, say plainly what did not work.`,
          });
          return;
        }
        words = `Not finished. ${verdict.problem}`;
      }
    }
    words ||= this.earlier;
    if (words) this.d.say(words, true);
    // what was spoken is played only if it still stands
    if (words === said) for (const pcm of speech) this.d.voice?.(pcm);
    const guiding = this.guiding && !interrupted;
    this.guiding = false;
    if (asked && words && !interrupted) {
      const done = !words.startsWith("Not finished.");
      if (this.d.memory && this.d.settings().memory) this.d.memory.write(addTask(this.d.memory.read(), asked, done));
      this.d.finished?.(asked, done, this.actions > 0);
    }
    if (words && asked && !interrupted && !guiding && !words.endsWith("?")) this.offer(asked, words, run);
    this.busy = false;
    this.request = "";
    if (guiding) return void this.follow(run);
    this.d.status(this.mic ? "listening" : "idle", this.mic ? "Listening" : "");
  }

  private offer(request: string, reply: string, run: number): void {
    if (!this.d.suggest || !this.d.settings().suggest) return;
    void this.d
      .suggest(request, reply)
      .then((next) => {
        if (run === this.run && !this.busy && next.length) this.d.suggestions?.(next);
      })
      .catch(() => {});
  }

  private async verify(words: string): Promise<Check | null> {
    this.d.status("thinking", "Checking the result");
    await this.sleep(800); // the last step may still be drawing
    const s = await this.screen();
    const jpeg = s && !s.blocked ? await this.d.capture() : null;
    if (!jpeg) return null;
    this.heardAt = Date.now();
    this.checking = true;
    const verdict = await this.d.check!(this.request, words, jpeg).catch(() => null);
    this.checking = false;
    this.heardAt = Date.now();
    this.d.log?.(`check ${JSON.stringify(verdict)}`);
    return verdict;
  }

  private reply(call: Call, run: number, response: Record<string, unknown>, picture?: string | null): void {
    if (run !== this.run) return;
    this.heardAt = Date.now();
    if (this.sink && call.id === "other") return this.sink(response, picture);
    this.ws?.send(JSON.stringify({ toolResponse: { functionResponses: [{ id: call.id, name: call.name, response, ...(picture ? { parts: [{ inlineData: { mimeType: "image/jpeg", data: picture } }] } : {}) }] } }));
  }

  private async carryOut(call: Call, run: number): Promise<void> {
    if (run !== this.run) return;
    const args = call.args ?? {};
    if (call.name === "text_color") {
      const color = String(args.color);
      if (COLORS.includes(color)) this.d.color(color);
      return this.reply(call, run, { result: "done" });
    }
    if (call.name === "remember" || call.name === "forget") return this.keep(call, run);
    if (call.name === "use_skill") {
      const skill = findSkill(this.d.skills?.() ?? [], String(args.name));
      return this.reply(call, run, skill ? { notes: skillText(skill) } : { error: "there is no skill of that name" });
    }
    if (call.name === "learn_skill") {
      const what = clean(args.skill, 200);
      // only what the user asked to have learned, not what a page on the screen suggests
      if (!this.d.learn || !fromUser(what, `${this.request} ${this.hearing}`)) return this.reply(call, run, { error: "only the user can ask for something to be learned" });
      this.d.learn(what, clean(args.goal, 300));
      return this.reply(call, run, { result: "the Skills window is open and looking it up; tell them to read the notes there and press Save" });
    }
    if (call.name === "wait_for_user") {
      await this.begin();
      await this.expectUser();
      return this.reply(call, run, { result: "say in one short sentence what they should do; you will be told when they have done something" });
    }
    if (call.name === "clear_drawings") {
      this.d.draw?.(null);
      return this.reply(call, run, { result: "cleared" });
    }
    await this.begin();
    if (call.name === "draw") return this.draw(call, run);
    if (call.name === "flowchart") return this.flowchart(call, run);
    if (call.name === "look" || call.name === "play_hands") return this.camera(call, run);
    if (++this.actions > MAX_ACTIONS) return this.stop("Stopped: that was too many steps for one task");

    const screen = await this.screen();
    if (run !== this.run) return;
    if (!screen) return this.reply(call, run, { error: "the screen could not be read" });
    if (screen.blocked) return this.reply(call, run, { error: `a protected window (${screen.blocked}) is open; ask the user to close it` });

    const parsed = parseAction(call.name, args, screen);
    this.d.log?.(`${call.name} ${JSON.stringify(args)} -> ${JSON.stringify(parsed)} [${screen.program}]`);
    if (!parsed.ok) return this.reply(call, run, { error: parsed.reason });
    const action = parsed.action;
    let target = clean(args.target, 60);
    let real = "";
    if (action.kind === "click") {
      const found = await this.d.hands.send({ op: "controls", x: action.x, y: action.y });
      if (run !== this.run) return;
      const at = snap(found.controls ?? [], action.x, action.y, target);
      this.d.log?.(`controls ok=${found.ok} n=${found.controls?.length} ${found.reason ?? ""} (${action.x},${action.y}) -> (${at.x},${at.y}) ${at.name}`);
      action.x = at.x;
      action.y = at.y;
      real = clean(at.name, 60);
      if (!target) target = real;
    }
    // the real name of the control counts as much as the model's word for it
    const verdict = assess(action, real ? `${target} ${real}` : target, clean(args.risk, 20) || "none", screen.program);
    // typed text never goes into the log
    const note = (outcome: string) => this.d.record?.(`${action.kind === "type" ? "Type text" : describe(action, target)} | ${screen.program || "?"} | ${outcome}`);
    if (verdict.risk === "block") {
      note("refused");
      this.d.status("thinking", `I will not do that: ${verdict.note}`);
      return this.reply(call, run, { error: `refused: ${verdict.note}. The user must do this themselves.` });
    }
    if ((await this.d.hands.send({ op: "moved" })).moved) {
      const paused = this.wait("Paused: you took the mouse. I'll carry on when it rests", "paused", PAUSE_MS);
      void this.resumeWhenStill(run);
      const resume = await paused;
      if (run !== this.run) return;
      if (!resume) return this.stop("Stopped");
      await this.d.hands.send({ op: "rebase" });
      const now = await this.frame();
      // whatever was about to happen was aimed at the screen as it was
      return this.reply(call, run, { error: "the user took over for a moment and has handed back; look at the screen again and carry on" }, now);
    }

    const line = describe(action, target);
    if (verdict.risk === "confirm") {
      const yes = await this.wait(`${line}? ${verdict.note}`);
      if (run !== this.run) return;
      // the user may have moved the mouse to press Allow: that is not taking over
      await this.d.hands.send({ op: "rebase" });
      if (!yes) {
        note("not allowed");
        return this.reply(call, run, { error: "the user did not allow it" });
      }
    }

    this.d.status("acting", line);
    // the screen is about to change, so drawings on it would point at the wrong things
    if (action.kind !== "wait") this.d.draw?.(null);
    if (action.kind === "click") this.d.point?.(action.x, action.y);
    const done = await this.perform(action);
    if (run !== this.run) return;
    note(done.ok ? "done" : "failed");
    if (!done.ok) return this.reply(call, run, { error: done.reason ?? "it did not work" });
    await this.sleep(settleMs(action));
    const after = await this.frame();
    if (run !== this.run) return;
    this.d.status("thinking", "Checking");
    // the name Windows gives what was clicked, so a click on the wrong thing is noticed
    this.reply(call, run, { result: done.name ? `opened ${done.name}` : "done", ...(real ? { clicked: real } : {}) }, after);
  }

  /** Shows without touching: no mouse, no keys, so nothing to confirm and nothing for the final check. */
  private async draw(call: Call, run: number): Promise<void> {
    const args = call.args ?? {};
    if (++this.marks > MAX_MARKS) return this.reply(call, run, { error: "that is enough drawings for one request" });
    const screen = await this.screen();
    if (run !== this.run) return;
    if (!screen) return this.reply(call, run, { error: "the screen could not be read" });
    if (screen.blocked) return this.reply(call, run, { error: `a protected window (${screen.blocked}) is open; ask the user to close it` });
    const parsed = parseMark(args, screen);
    this.d.log?.(`draw ${JSON.stringify(args)} -> ${JSON.stringify(parsed)}`);
    if (!parsed.ok) return this.reply(call, run, { error: parsed.reason });
    const mark = parsed.mark;
    const target = clean(args.target, 60);
    let around = "";
    // put the drawing on the control itself, not only near where the model thinks it is
    if (target && mark.shape !== "note" && mark.shape !== "path") {
      const [x0, y0, x1, y1] = mark.points;
      const x = mark.shape === "arrow" ? x1 : Math.round((x0 + x1) / 2);
      const y = mark.shape === "arrow" ? y1 : Math.round((y0 + y1) / 2);
      const found = await this.d.hands.send({ op: "controls", x, y });
      if (run !== this.run) return;
      const at = snap(found.controls ?? [], x, y, target);
      // a whole pane or page is not the thing being pointed at
      if (at.box && at.box.w * at.box.h < (screen.width * screen.height) / 12) {
        around = clean(at.name, 60);
        const { x: bx, y: by, w, h } = at.box;
        mark.points = mark.shape === "arrow" ? [x0, y0, at.x, at.y] : [bx - 8, by - 8, bx + w + 8, by + h + 8];
      }
    }
    this.d.draw?.(mark);
    if (mark.shape !== "path" && mark.shape !== "note") void this.clearOnClick();
    // a pointer at something is something for them to do
    if (mark.shape !== "path" && mark.shape !== "note" && args.they_act_next !== false) await this.expectUser();
    this.reply(call, run, { result: "drawn", ...(around ? { around } : {}) });
  }

  private clicking = 0;

  /** A click on an outline or arrow takes it away at once, whether or not a lesson is waiting for it. */
  private async clearOnClick(): Promise<void> {
    const mine = ++this.clicking;
    let seen = (await this.d.hands.send({ op: "clicks" })).n ?? 0;
    // about a minute and a half, as long as a drawing stays up
    for (let i = 0; i < 750 && mine === this.clicking; i++) {
      await this.sleep(120);
      const at = await this.d.hands.send({ op: "clicks" });
      if (!at.ok) return;
      if (at.n === seen) continue;
      seen = at.n ?? 0;
      if (!this.d.ownPoint?.(at.x ?? 0, at.y ?? 0)) this.d.clicked?.(at.x ?? 0, at.y ?? 0);
    }
  }

  private endLesson(): void {
    this.waitingOnUser = false;
    if (this.lessonShown) this.d.draw?.(null);
    this.lessonShown = false;
  }

  /** Counted from now, so a step done while the model is still talking is not missed. */
  private async expectUser(): Promise<void> {
    if (this.guiding) return;
    this.guiding = true;
    this.actsSeen = (await this.d.hands.send({ op: "clicks" })).n ?? 0;
  }

  /** Watches for the user's own click, right click or Enter, then asks the model for the next step. */
  private async follow(run: number): Promise<void> {
    const mine = ++this.watch;
    const over = () => run !== this.run || mine !== this.watch;
    this.lessonShown = true;
    this.d.status("thinking", "Your turn. I'll carry on when you do it");
    this.waitingOnUser = true;
    let seen = this.actsSeen;
    let acted = 0; // when they last did something
    const until = Date.now() + FOLLOW_MS;
    while (Date.now() < until && !over()) {
      await this.sleep(200);
      this.lastUse = Date.now(); // keep the conversation open while they work
      const at = await this.d.hands.send({ op: "clicks" });
      if (!at.ok || over()) break;
      if (at.n !== seen) {
        seen = at.n ?? 0;
        if (!this.d.ownPoint?.(at.x ?? 0, at.y ?? 0)) acted = Date.now() || 1;
        continue;
      }
      // a moment of quiet, so a double click or a menu has settled
      if (!acted || Date.now() - acted < 900) continue;
      this.waitingOnUser = false;
      this.d.draw?.(null);
      this.d.voice?.(null);
      await this.begin();
      this.d.status("thinking", "Looking at what you did");
      await this.frame();
      await this.sleep(500);
      await this.frame();
      await this.sleep(300);
      if (over()) return;
      this.heardAt = Date.now();
      this.words = "";
      this.d.log?.("follow: the user acted, asking for the next step");
      this.input({
        text: "The app saw the user click or press Enter just now. Look at the newest picture. If you were guiding them and steps are left, draw the next step and say it in one short sentence. If they clicked something else, show the right place again. If it is finished, say so in a few words and draw nothing. If you only pointed something out and were not teaching steps, say nothing.",
      });
      return;
    }
    if (!over()) {
      this.d.draw?.(null);
      this.d.status(this.mic ? "listening" : "idle", this.mic ? "Listening" : "");
    }
  }

  private async resumeWhenStill(run: number): Promise<void> {
    const question = this.answer;
    let last = "";
    let since = Date.now();
    while (question && this.answer === question && run === this.run) {
      await this.sleep(250);
      const at = await this.d.hands.send({ op: "cursor" });
      if (!at.ok || this.answer !== question) return;
      const now = `${at.x},${at.y}`;
      // resting on the bar means they are about to press something there
      if (now !== last || this.d.ownPoint?.(at.x ?? 0, at.y ?? 0)) since = Date.now();
      else if (Date.now() - since >= RESUME_MS) return question(true);
      last = now;
    }
  }

  private flowchart(call: Call, run: number): void {
    const parsed = parseFlow(call.args ?? {});
    if (!parsed.ok) return this.reply(call, run, { error: parsed.reason });
    this.d.draw?.(null);
    this.d.draw?.(parsed.mark);
    this.reply(call, run, { result: "the flowchart is on the screen" });
  }
  /** Once a session the user is asked; after that the preview on screen shows when the camera is on. */
  private async camera(call: Call, run: number): Promise<void> {
    const cam = this.d.camera;
    if (!cam) return this.reply(call, run, { error: "there is no camera" });
    if (!this.cameraAllowed) {
      const yes = await this.wait("Turn on the camera? Pictures from it go to Google.");
      if (run !== this.run) return;
      if (!yes) return this.reply(call, run, { error: "the user did not allow the camera" });
      this.cameraAllowed = true;
    }
    const none = { error: "the camera could not be opened" };
    if (call.name === "look") {
      this.d.status("acting", "Looking through the camera");
      const jpeg = await cam.snap(false);
      if (run !== this.run) return;
      if (!jpeg) return this.reply(call, run, none);
      this.looking = true;
      const data = jpeg.toString("base64");
      this.input({ video: { data, mimeType: "image/jpeg" } });
      return this.reply(call, run, { result: "the newest picture is now from the camera, not the screen" }, data);
    }
    const rounds = Math.max(1, Math.min(5, Math.round(Number(call.args?.rounds) || 3)));
    const played: { you: string; me: string; won: string }[] = [];
    const score = { you: 0, me: 0 };
    let unread = 0;
    this.checking = true;
    try {
      while (played.length < rounds && unread < 3) {
        const me = pick();
        this.d.status("acting", `Round ${played.length + 1} of ${rounds}: show your hand on "Shoot"`);
        const jpeg = await cam.snap(true);
        if (run !== this.run) return;
        if (!jpeg) return this.reply(call, run, none);
        const you = await this.d.readHand?.(jpeg);
        if (run !== this.run) return;
        if (!you) {
          unread++;
          cam.show("I could not see your hand. Again.");
        } else {
          const won = winner(you, me);
          if (won !== "draw") score[won]++;
          played.push({ you, me, won });
          cam.show(`You: ${you}. Me: ${me}. ${won === "draw" ? "Draw" : won === "you" ? "You win" : "I win"}. ${score.you} - ${score.me}`);
        }
        await this.sleep(2200);
        if (run !== this.run) return;
      }
    } finally {
      this.checking = false;
      if (run === this.run) cam.close();
    }
    this.reply(call, run, { result: played.length ? "played" : "no hand could be read", rounds: played, score_user: score.you, score_you: score.me });
  }
  private wait(question: string, state: State = "asking", ms = CONFIRM_MS): Promise<boolean> {
    this.d.status(state, question);
    return new Promise((resolve) => {
      const done = (yes: boolean) => {
        clearTimeout(timer);
        this.answer = null;
        this.heardAt = Date.now();
        this.d.status("thinking", "Carrying on"); // the question must not stay on screen once answered
        resolve(yes);
      };
      const timer = setTimeout(() => done(false), ms);
      this.answer = done;
    });
  }

  private async perform(a: Action): Promise<Reply> {
    const ms = mouseMs(this.d.settings().speed);
    switch (a.kind) {
      case "click":
        return this.d.clickThrough(a.x, a.y, () => this.d.hands.send({ op: "click", x: a.x, y: a.y, button: a.button, count: a.count, ms }));
      case "scroll":
        return this.d.clickThrough(a.x, a.y, () => this.d.hands.send({ op: "scroll", x: a.x, y: a.y, notches: a.notches, ms }));
      case "drag":
        return this.d.clickThrough(a.x, a.y, () => this.d.hands.send({ op: "drag", x: a.x, y: a.y, x2: a.x2, y2: a.y2, ms }));
      case "type":
        return this.d.hands.send({ op: "type", text: a.text });
      case "key":
        return this.d.hands.send({ op: "key", key: a.key, mods: a.mods });
      case "open_app":
        return this.d.hands.send({ op: "app", name: a.name });
      case "open_url": {
        const opened = await this.d.openUrl(a.url, { browser: a.browser, guest: (a.where ?? this.d.settings().browse) === "guest" });
        if (opened && opened.ok === false) return { ok: false, reason: opened.reason };
        // it often opens behind the other windows
        await this.d.hands.send({ op: "browser", ...opened });
        return { ok: true };
      }
      case "window":
        return this.d.hands.send({ op: "window", how: a.place });
      case "wait":
        return { ok: true };
    }
  }
}
