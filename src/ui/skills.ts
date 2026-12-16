import type { Bridge } from "./bridge.ts";
import type { Skill } from "../core/skills.ts";

const hg = (window as unknown as { hg: Bridge }).hg;
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const learn = el<HTMLFormElement>("learn");
const draft = el<HTMLFormElement>("draft");
const value = (form: HTMLFormElement, name: string) => form.elements.namedItem(name) as HTMLInputElement;

interface State {
  skills: Skill[];
  draft: Skill | null;
  busy: string;
  error: string;
}

let shown = "";
let sources: string[] = [];

/** Text only: what a skill says came from the web, so none of it is ever treated as markup. */
function make(tag: string, text = "", cls = ""): HTMLElement {
  const e = document.createElement(tag);
  e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function button(text: string, run: () => void): HTMLElement {
  const b = make("button", text, "ghost") as HTMLButtonElement;
  b.type = "button";
  b.onclick = run;
  return b;
}

function card(s: Skill): HTMLElement {
  const box = make("details", "", "skill");
  const score = s.tried ? `${s.passed} of ${s.tried} practice runs passed` : "not practised yet";
  box.append(make("summary", `${s.name} (${score})`), make("p", s.about, "note"), make("pre", s.steps));
  s.tests.forEach((task, index) => {
    const line = make("p");
    line.append(button("Practise", () => void hg.invoke("skills:test", { name: s.name, index })), ` ${task}`);
    box.append(line);
  });
  const problem = document.createElement("input");
  problem.placeholder = "What went wrong?";
  problem.maxLength = 500;
  const row = make("p");
  row.append(
    problem,
    button("Improve", () => problem.value.trim() && void hg.invoke("skills:improve", { name: s.name, problem: problem.value })),
    button("Edit", () => fill(s)),
    button("Delete", () => confirm(`Delete "${s.name}"?`) && void hg.invoke("skills:delete", s.name)),
  );
  box.append(row);
  return box;
}

function fill(s: Skill): void {
  for (const name of ["name", "about", "steps"] as const) value(draft, name).value = s[name];
  value(draft, "tests").value = s.tests.join("\n");
  sources = s.sources;
  el("sources").textContent = s.sources.length ? `Sources: ${s.sources.map((u) => new URL(u).hostname).join(", ")}` : "No sources were given.";
  el("result").textContent = "";
  draft.hidden = false;
  draft.scrollIntoView();
}

function show(state: State): void {
  el("progress").textContent = state.busy ? `${state.busy}…` : state.error;
  el<HTMLButtonElement>("go").disabled = !!state.busy;
  const next = JSON.stringify(state.draft);
  // only a new draft replaces what is being edited
  if (next !== shown) {
    shown = next;
    if (state.draft) fill(state.draft);
    else draft.hidden = true;
  }
  el("list").replaceChildren(...(state.skills.length ? state.skills.map(card) : [make("p", "Nothing saved yet.", "note")]));
}

learn.addEventListener("submit", (e) => {
  e.preventDefault();
  void hg.invoke("skills:learn", Object.fromEntries(new FormData(learn)));
});
draft.addEventListener("submit", (e) => {
  e.preventDefault();
  const d = Object.fromEntries(new FormData(draft)) as Record<string, string>;
  void hg.invoke("skills:save", { ...d, tests: (d.tests ?? "").split("\n"), sources }).then((r) => {
    el("result").textContent = (r as { message: string }).message;
    if ((r as { ok: boolean }).ok) {
      draft.hidden = true;
      learn.reset();
    }
  });
});
el("discard").onclick = () => {
  draft.hidden = true;
  void hg.invoke("skills:discard");
};
hg.on("skills", (s) => show(s as State));
void hg.invoke("skills:get").then((s) => show(s as State));
