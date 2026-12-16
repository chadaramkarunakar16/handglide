import type { Bridge } from "./bridge.ts";

const hg = (window as unknown as { hg: Bridge }).hg;
const form = document.getElementById("form") as HTMLFormElement;
const result = document.getElementById("result")!;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;

type Info = { name: string; act: string; light: string; voice: boolean; keys: string };
let info: Record<string, Info> = {};
let saved: Record<string, boolean> = {};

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
}

void hg.invoke("settings:get").then((data) => {
  const s = data as Record<string, string | boolean> & { providers: Record<string, Info>; hasKey: Record<string, boolean> };
  info = s.providers;
  saved = s.hasKey;
  for (const name of ["provider", "model", "otherModel", "speed", "shortcut", "color", "speak", "browse", "instructions", "protect"]) field(name).value = String(s[name]);
  field("suggest").value = s.suggest ? "on" : "off";
  field("saver").value = s.saver ? "on" : "off";
  about();
});
field("provider").addEventListener("change", about);

form.addEventListener("submit", (e) => {
  e.preventDefault();
  void hg.invoke("settings:save", Object.fromEntries(new FormData(form))).then((data) => {
    const r = data as { ok: boolean; message: string };
    result.textContent = r.message;
    if (field("key").value && r.ok) {
      field("key").value = "";
      saved[field("provider").value] = true;
      about();
    }
  });
});
