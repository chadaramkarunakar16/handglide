import type { Bridge } from "./bridge.ts";

const hg = (window as unknown as { hg: Bridge }).hg;
const form = document.getElementById("form") as HTMLFormElement;
const result = document.getElementById("result")!;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

type Info = { name: string; act: string; light: string; voice: boolean; keys: string };
let info: Record<string, Info> = {};
let saved: Record<string, boolean> = {};
/** The facts as first shown, so that saving changes only what was edited. */
let shown = "";

type About = { facts: string[]; history: { day: string; request: string; done: boolean }[] };

function about_you(m: About): void {
  shown = m.facts.join("\n");
  field("facts").value = shown;
  (document.getElementById("history") as HTMLTextAreaElement).value = m.history.map((h) => `${h.day}  ${h.request}${h.done ? "" : " (not finished)"}`).reverse().join("\n");
}

/** The words about the key follow the provider chosen. */
function about(): void {
  const provider = field("provider").value;
  const p = info[provider];
  if (!p) return;
  field("key").placeholder = saved[provider] ? "A key is saved. Type a new one to replace it." : "Paste your key";
  document.getElementById("keyhelp")!.textContent = `From ${p.keys}. Encrypted by Windows on this computer and sent only to ${p.name}. Judging and suggestions use the cheaper ${p.light}.`;
  document.getElementById("sent")!.textContent = `While you use HandGlide, pictures of your screen${p.voice ? " and your voice" : ""} go to ${p.name}, under their terms. HandGlide stores neither.${p.voice ? "" : " Voice is not available with this provider: type your requests."}`;
  field("otherModel").placeholder = p.act;
  for (const e of document.querySelectorAll<HTMLElement>(".gemini")) e.hidden = provider !== "gemini";
  for (const e of document.querySelectorAll<HTMLElement>(".other")) e.hidden = provider === "gemini";
  const plan = provider === "chatgpt";
  el("plan").hidden = !plan;
  const own = provider === "claude";
  el("keyrow").hidden = plan || own;
  el("claude").hidden = !own;
  if (own) {
    el("claudewho").textContent = installed
      ? "Claude Code is installed. Requests use whatever it is signed in with: run claude in a terminal and type /login to use your subscription."
      : "Install Claude Code from claude.com/claude-code, run claude once and type /login.";
    el("sent").textContent = "While you use HandGlide, pictures of your screen go to Anthropic, under your Claude terms. For voice, the microphone uses Windows voice typing, which sends your speech to Microsoft.";
  }
  if (plan) {
    el("planwho").textContent = planned.email ? `Signed in as ${planned.email}. Requests use your ChatGPT plan.` : "Sign in to use your ChatGPT plan. No API key needed.";
    el("signin").hidden = !!planned.email;
    el("signout").hidden = !planned.email;
    field("otherModel").placeholder = planned.model || p.act;
    el("sent").textContent = "While you use HandGlide, pictures of your screen go to OpenAI, under your ChatGPT terms. For voice, the microphone uses Windows voice typing, which sends your speech to Microsoft.";
  }
  el("setup").hidden = field("connect").value === "off";
}

const el = (id: string) => document.getElementById(id)!;
let planned = { email: "", model: "" };
let installed = false;

async function reload(): Promise<void> {
  const d = (await hg.invoke("settings:get")) as { about: About; plan: typeof planned; provider: string };
  planned = d.plan;
  about_you(d.about);
  about();
}

for (const [button, channel] of [["signin", "chatgpt:signin"], ["signout", "chatgpt:signout"]] as const) {
  el(button).addEventListener("click", () => {
    result.textContent = button === "signin" ? "Finish signing in in your browser" : "Signing out";
    void hg.invoke(channel).then((data) => {
      result.textContent = (data as { message: string }).message;
      return reload();
    });
  });
}
el("skills").addEventListener("click", () => hg.send("open-skills"));

void hg.invoke("settings:get").then((data) => {
  const s = data as Record<string, string | boolean> & { providers: Record<string, Info>; hasKey: Record<string, boolean> };
  const more = data as unknown as { plan: typeof planned; setup: { json: string; claudeCode: string } };
  planned = more.plan;
  (el("setupjson") as HTMLTextAreaElement).value = more.setup.json;
  (el("setupcli") as HTMLTextAreaElement).value = more.setup.claudeCode;
  el("first").hidden = Object.values(s.hasKey).some(Boolean);
  info = s.providers;
  installed = s.hasKey.claude === true;
  saved = s.hasKey;
  for (const name of ["provider", "model", "otherModel", "speed", "shortcut", "color", "speak", "browse", "instructions", "protect", "connect"]) field(name).value = String(s[name]);
  field("suggest").value = s.suggest ? "on" : "off";
  field("saver").value = s.saver ? "on" : "off";
  field("memory").value = s.memory ? "on" : "off";
  about_you((data as { about: About }).about);
  about();
});
field("provider").addEventListener("change", about);
field("connect").addEventListener("change", about);

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void hg.invoke("settings:save", { ...Object.fromEntries(new FormData(form)), shownFacts: shown }).then((data) => {
    const r = data as { ok: boolean; message: string };
    result.textContent = r.message;
    field("forgetHistory").checked = false;
    void hg.invoke("settings:get").then((d) => about_you((d as { about: About }).about));
    if (field("key").value && r.ok) {
      field("key").value = "";
      saved[field("provider").value] = true;
      about();
    }
  });
});
