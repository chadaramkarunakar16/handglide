// The words on the screen: what was heard, and the replies, which fade after a while. It never takes a click.
import type { Bridge } from "./bridge.ts";

const hg = (window as unknown as { hg: Bridge }).hg;
const lines = document.getElementById("lines")!;
const heard = document.getElementById("heard")!;
let live: HTMLDivElement | null = null;
let heardTimer = 0;

hg.on("say", (data) => {
  const { text, final } = data as { text: string; final: boolean };
  if (!text) {
    if (final && !live) return;
    live?.remove();
    live = null;
    return;
  }
  live ??= lines.appendChild(document.createElement("div"));
  live.textContent = text;
  if (final) {
    const done = live;
    live = null;
    setTimeout(() => done.classList.add("fade"), 7500);
    setTimeout(() => done.remove(), 9000);
  }
  while (lines.children.length > 3) lines.firstElementChild!.remove();
});

hg.on("heard", (text) => {
  heard.textContent = String(text);
  clearTimeout(heardTimer);
  heardTimer = window.setTimeout(() => (heard.textContent = ""), 4000);
});

hg.on("color", (color) => document.body.style.setProperty("--ink", String(color)));

// a short ring where the next click lands
hg.on("point", (data) => {
  const { x, y } = data as { x: number; y: number };
  const ring = document.body.appendChild(document.createElement("div"));
  ring.className = "ring";
  ring.style.left = `${x}px`;
  ring.style.top = `${y}px`;
  setTimeout(() => ring.remove(), 750);
});

// ---- drawings --------------------------------------------------------------------------------------------------------

const SVG = "http://www.w3.org/2000/svg";
/** A drawing left this long is surely about a screen that has moved on. */
const STALE_MS = 120_000;

interface Mark {
  shape: "circle" | "box" | "arrow" | "path" | "note" | "flow";
  points: number[];
  text: string;
  steps?: { title: string; detail: string }[];
}

interface Drawn {
  el: HTMLDivElement;
  close: HTMLButtonElement;
  area: { left: number; top: number; right: number; bottom: number };
  timer: number;
  /** An outline or arrow: clicking what it points at removes it. */
  pointer: boolean;
}

const drawn = new Set<Drawn>();
let over = false;

function hover(on: boolean): void {
  if (on === over) return;
  over = on;
  hg.send("hover", on);
}

function remove(d: Drawn): void {
  clearTimeout(d.timer);
  d.el.remove();
  drawn.delete(d);
  hover(false);
}

/** The outline, once in black and once on top in the text colour, so it shows on any background. */
function stroke(svg: SVGSVGElement, d: string): void {
  for (const kind of ["halo", "ink"]) {
    const path = svg.appendChild(document.createElementNS(SVG, "path"));
    path.setAttribute("d", d);
    path.setAttribute("pathLength", "1");
    path.setAttribute("class", kind);
  }
}

function outline(m: Mark): string {
  const [x0, y0, x1, y1] = m.points;
  if (m.shape === "arrow") {
    const angle = Math.atan2(y1 - y0, x1 - x0);
    const barb = (turn: number) => `${x1 - 18 * Math.cos(angle + turn)} ${y1 - 18 * Math.sin(angle + turn)}`;
    return `M${x0} ${y0}L${x1} ${y1}M${barb(0.5)}L${x1} ${y1}L${barb(-0.5)}`;
  }
  if (m.shape === "path") return m.points.reduce((d, v, i) => d + (i % 2 ? ` ${v}` : `${i ? "L" : "M"}${v}`), "");
  const w = x1 - x0;
  const h = y1 - y0;
  // round things get a ring, long ones a rounded frame
  if (m.shape === "circle" && w < h * 1.6 && h < w * 1.6) {
    const r = Math.max(w, h) / 2;
    const cx = x0 + w / 2;
    const cy = y0 + h / 2;
    return `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0`;
  }
  const r = m.shape === "circle" ? Math.min(w, h) / 2 : Math.min(8, w / 2, h / 2);
  return `M${x0 + r} ${y0}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}z`;
}

/** A flowchart in the middle of the screen; each step appears after the one before it. */
function chart(m: Mark): HTMLElement {
  const panel = document.createElement("section");
  const show = (el: HTMLElement, i: number) => (el.style.animationDelay = `${i * 1.1}s`);
  if (m.text) panel.appendChild(document.createElement("h2")).textContent = m.text;
  m.steps!.forEach((step, i) => {
    if (i) {
      const arrow = panel.appendChild(document.createElement("i"));
      show(arrow, i - 0.4);
    }
    const card = panel.appendChild(document.createElement("article"));
    card.appendChild(document.createElement("b")).textContent = step.title;
    card.appendChild(document.createElement("span")).textContent = step.detail;
    show(card, i);
  });
  return panel;
}

function add(m: Mark): void {
  const el = document.body.appendChild(document.createElement("div"));
  el.className = "mark";
  const xs = m.points.filter((_, i) => !(i % 2));
  const ys = m.points.filter((_, i) => i % 2);
  const area = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
  if (m.shape === "flow") {
    const box = el.appendChild(chart(m)).getBoundingClientRect();
    Object.assign(area, { left: box.left, top: box.top, right: box.right, bottom: box.bottom });
  } else if (m.shape !== "note") {
    const svg = el.appendChild(document.createElementNS(SVG, "svg"));
    stroke(svg, outline(m));
  }
  if (m.text && m.shape !== "flow") {
    const note = el.appendChild(document.createElement("p"));
    note.textContent = m.text;
    // an arrow is labelled at its tail, a shape just under it
    const x = m.shape === "arrow" || m.shape === "note" ? m.points[0] : area.left;
    const y = m.shape === "arrow" || m.shape === "note" ? m.points[1] : area.bottom + 8;
    note.style.left = `${Math.max(8, Math.min(x, innerWidth - note.offsetWidth - 8))}px`;
    note.style.top = `${Math.max(8, Math.min(y, innerHeight - note.offsetHeight - 8))}px`;
    const box = note.getBoundingClientRect();
    area.left = Math.min(area.left, box.left);
    area.top = Math.min(area.top, box.top);
    area.right = Math.max(area.right, box.right);
    area.bottom = Math.max(area.bottom, box.bottom);
  }
  const close = el.appendChild(document.createElement("button"));
  close.textContent = "\u00d7";
  close.title = "Remove this drawing";
  close.style.left = `${Math.max(2, area.left - 24)}px`;
  close.style.top = `${Math.max(2, area.top - 24)}px`;
  const pointer = m.shape === "circle" || m.shape === "box" || m.shape === "arrow";
  const entry: Drawn = { el, close, area, pointer, timer: window.setTimeout(() => remove(entry), STALE_MS) };
  close.addEventListener("click", () => remove(entry));
  drawn.add(entry);
}

hg.on("draw", (data) => {
  if (data) add(data as Mark);
  else for (const d of [...drawn]) remove(d);
});

hg.on("clicked", (data) => {
  const { x, y } = data as { x: number; y: number };
  const hit = [...drawn].some(({ pointer, area: a }) => pointer && x >= a.left - 24 && x <= a.right + 24 && y >= a.top - 24 && y <= a.bottom + 24);
  // one step is often drawn with more than one outline: the click that hits any of them finishes with all of them
  if (hit) for (const d of [...drawn]) if (d.pointer) remove(d);
});

// The close button appears when the pointer is near a drawing, and only the button itself takes a click.
addEventListener("mousemove", (e) => {
  let onButton = false;
  for (const d of drawn) {
    const a = d.area;
    d.el.classList.toggle("near", e.clientX >= a.left - 30 && e.clientX <= a.right + 10 && e.clientY >= a.top - 30 && e.clientY <= a.bottom + 10);
    const b = d.close.getBoundingClientRect();
    onButton ||= e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
  }
  hover(onButton);
});

// ---- the camera: only while asked for, and always with its picture on screen ------------------------------------------

let cam: { box: HTMLDivElement; video: HTMLVideoElement; cue: HTMLParagraphElement; stream: MediaStream } | null = null;
/** Goes up on close, so a countdown that was running gives up. */
let session = 0;
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

function closeCamera(): void {
  session++;
  cam?.stream.getTracks().forEach((t) => t.stop());
  cam?.box.remove();
  cam = null;
}

async function openCamera(): Promise<typeof cam> {
  if (cam) return cam;
  const mine = session;
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480, facingMode: "user" } });
  if (mine !== session) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }
  const box = document.body.appendChild(document.createElement("div"));
  box.id = "cam";
  const video = box.appendChild(document.createElement("video"));
  const cue = box.appendChild(document.createElement("p"));
  cue.textContent = "Camera on";
  video.muted = true;
  video.srcObject = stream;
  await video.play();
  await pause(700); // the first frames are dark
  return (cam = { box, video, cue, stream });
}

async function snap(countdown: boolean): Promise<ArrayBuffer | null> {
  const mine = session;
  const c = await openCamera();
  if (!c) return null;
  if (countdown) {
    for (const word of ["Rock", "Paper", "Scissors", "Shoot!"]) {
      c.cue.textContent = word;
      await pause(word === "Shoot!" ? 600 : 650);
      if (mine !== session) return null;
    }
  }
  const canvas = document.createElement("canvas");
  canvas.width = c.video.videoWidth;
  canvas.height = c.video.videoHeight;
  canvas.getContext("2d")!.drawImage(c.video, 0, 0);
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
  c.cue.textContent = countdown ? "Looking..." : "Camera on";
  return blob ? blob.arrayBuffer() : null;
}

hg.on("camera", (data) => {
  const d = data as { op: "snap" | "show" | "close"; id?: number; countdown?: boolean; text?: string };
  if (d.op === "close") return closeCamera();
  if (d.op === "show") {
    if (cam) cam.cue.textContent = d.text ?? "";
    return;
  }
  void snap(d.countdown === true)
    .catch(() => null)
    .then((jpeg) => hg.send("shot", { id: d.id, jpeg }));
});
