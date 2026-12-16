import type { Bridge } from "./bridge.ts";

const hg = (window as unknown as { hg: Bridge }).hg;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const text = $<HTMLTextAreaElement>("text");
const mic = $<HTMLButtonElement>("mic");
const status = $("status");
const confirmRow = $("confirm");
const box = $("box");

const orb = $<HTMLButtonElement>("orb");
/** How long the bar stays open with nothing going on before it shrinks to the logo. */
const REST_AFTER = 6000;
let resting = false;
let settle: ReturnType<typeof setTimeout> | undefined;

const fit = () => {
  if (!resting) hg.send("resize", Math.ceil(box.getBoundingClientRect().height) + 16);
};

function rest(on: boolean): void {
  resting = on;
  box.hidden = on;
  orb.hidden = !on;
  if (on) hg.send("resize", "rest");
  else fit();
}

/** Open while there is something to see or type; otherwise back to the logo. */
function wake(): void {
  clearTimeout(settle);
  if (resting) rest(false);
  settle = setTimeout(() => {
    const busy = (document.body.dataset.state ?? "idle") !== "idle" || mic.classList.contains("on");
    if (!busy && !text.value && !box.matches(":hover")) rest(true);
    else wake();
  }, REST_AFTER);
}

text.addEventListener("input", () => {
  wake();
  fit();
});
text.addEventListener("keydown", (e) => {
  wake();
  if (e.key !== "Enter") return;
  e.preventDefault(); // Enter sends; it never adds a line
  if (text.value.trim()) {
    hg.send("ask", text.value);
    text.value = "";
    fit();
  }
});
// ---- voice without an API key: Windows voice typing writes into the box, and a pause sends it -----------------------

let dictating = false;
let paused: ReturnType<typeof setTimeout> | undefined;

function endDictation(): void {
  clearTimeout(paused);
  if (!dictating) return;
  dictating = false;
  mic.classList.remove("on");
}

function sendSpoken(): void {
  endDictation();
  if (!text.value.trim()) return;
  hg.send("ask-spoken", text.value);
  text.value = "";
  fit();
}

text.addEventListener("input", () => {
  if (!dictating) return;
  clearTimeout(paused);
  paused = setTimeout(sendSpoken, 2200);
});
// typing by hand means the words are being corrected: wait for Enter
text.addEventListener("keydown", (e) => {
  // voice typing itself sends key events, which are not the user's
  if (!e.metaKey && !e.ctrlKey && (e.key.length === 1 || e.key === "Backspace" || e.key === "Delete" || e.key === "Enter")) endDictation();
});
hg.on("dictate", () => {
  if (dictating) {
    // pressed again: done speaking
    status.textContent = "";
    sendSpoken();
    fit();
    return;
  }
  wake();
  text.focus();
  dictating = true;
  mic.classList.add("on");
  status.textContent = "Speak now. It sends when you pause; type to edit first.";
  fit();
  // nothing arrived: say what to check, then stop waiting
  clearTimeout(paused);
  paused = setTimeout(() => {
    status.textContent = "Nothing heard. Press Windows + H here and follow what Windows asks, or check Settings, Privacy, Speech.";
    fit();
    paused = setTimeout(endDictation, 20_000);
  }, 10_000);
});
hg.on("speak", (words) => {
  speechSynthesis.cancel();
  speechSynthesis.speak(new SpeechSynthesisUtterance(String(words)));
});

let lastEsc = 0;
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === "d") {
    e.preventDefault();
    hg.send("mic", !capture);
  }
  // the helper only listens while a task runs, so Esc twice is also caught here
  if (e.key === "Escape") {
    if (Date.now() - lastEsc < 1000) hg.send("stop");
    lastEsc = Date.now();
  }
});
mic.onclick = () => hg.send("mic", !capture);
$("play").onclick = () => hg.send("ask", "Play rock paper scissors with me, 3 rounds.");
$("stop").onclick = () => hg.send("stop");
$("settings").onclick = () => hg.send("open-settings");
$("hide").onclick = () => {
  hg.send("hide");
};
// the logo is both a button and a handle: a small movement while held drags it, a plain click opens the bar
let held: { x: number; y: number } | null = null;
let dragged = false;
orb.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  held = { x: e.screenX, y: e.screenY };
  dragged = false;
  orb.setPointerCapture(e.pointerId);
});
orb.addEventListener("pointermove", (e) => {
  if (!held || (!dragged && Math.hypot(e.screenX - held.x, e.screenY - held.y) < 4)) return;
  if (!dragged) {
    // where it was taken hold of, before it has moved
    dragged = true;
    hg.send("drag", "start");
  }
  hg.send("drag", "move");
});
for (const type of ["pointerup", "pointercancel"]) {
  orb.addEventListener(type, () => {
    held = null;
    if (dragged) hg.send("drag", "end");
  });
}
orb.onclick = (e) => {
  if (!dragged || e.detail === 0) hg.send("open");
  dragged = false;
};
$("yes").onclick = () => hg.send("allow", true);
$("no").onclick = () => hg.send("allow", false);

hg.on("status", (data) => {
  const s = data as { state: string; text: string };
  document.body.dataset.state = s.state;
  status.textContent = s.text;
  const paused = s.state === "paused";
  confirmRow.hidden = s.state !== "asking" && !paused;
  $("yes").textContent = paused ? "Resume" : "Allow";
  $("no").textContent = paused ? "Stop" : "Cancel";
  // a plain "idle" with nothing to say does not open a resting logo
  if (s.state !== "idle" || s.text) wake();
  fit();
});
hg.on("focus", () => {
  wake();
  text.focus();
});
hg.on("rest", () => {
  clearTimeout(settle);
  endDictation();
  text.blur();
  rest(true);
});

// ---- microphone: 16 kHz sound, only while it is on -------------------------------------------------------------------

let capture: { stream: MediaStream; context: AudioContext } | null = null;
let starting = false;

hg.on("mic", (on) => {
  mic.classList.toggle("on", on === true);
  if (on === true) wake();
  if (on === true) void startMic();
  else stopMic();
});

async function startMic(): Promise<void> {
  if (capture || starting) return;
  starting = true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    const context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule("mic-worklet.js");
    const node = new AudioWorkletNode(context, "pcm");
    node.port.onmessage = (e) => hg.send("audio", e.data);
    context.createMediaStreamSource(stream).connect(node);
    capture = { stream, context };
  } catch {
    status.textContent = "The microphone could not be opened";
    hg.send("mic", false);
    fit();
  } finally {
    starting = false;
  }
}

function stopMic(): void {
  capture?.stream.getTracks().forEach((t) => t.stop());
  void capture?.context.close();
  capture = null;
}

// ---- likely next steps, one tap each --------------------------------------------------------------------------------

const next = $("next");
hg.on("next", (data) => {
  next.replaceChildren(
    ...(data as string[]).map((step) => {
      const b = document.createElement("button");
      b.className = "ghost";
      b.textContent = step;
      b.onclick = () => hg.send("ask", step);
      return b;
    }),
  );
  next.hidden = !next.children.length;
  if (next.children.length) wake();
  fit();
});

// ---- the spoken reply: 24 kHz, 16 bit, mono, played piece after piece -----------------------------------------------

let speaker: AudioContext | null = null;
let due = 0;

hg.on("voice", (data) => {
  if (typeof data !== "string") {
    speechSynthesis.cancel();
    void speaker?.close();
    speaker = null;
    return;
  }
  if (!speaker) {
    speaker = new AudioContext({ sampleRate: 24000 });
    due = 0;
  }
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const pcm = new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  if (!pcm.length) return;
  const buffer = speaker.createBuffer(1, pcm.length, 24000);
  buffer.getChannelData(0).set(Float32Array.from(pcm, (v) => v / 32768));
  const source = speaker.createBufferSource();
  source.buffer = buffer;
  source.connect(speaker.destination);
  due = Math.max(due, speaker.currentTime + 0.05);
  source.start(due);
  due += buffer.duration;
});

// it opens ready to type, then settles into the logo
wake();
