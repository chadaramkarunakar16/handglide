import { contextBridge, ipcRenderer } from "electron";

const OUT = ["ask", "open", "mic", "audio", "stop", "allow", "hide", "open-settings", "resize", "settings:get", "settings:save", "hover", "shot", "open-skills", "ask-spoken", "drag", "chatgpt:signin", "chatgpt:signout", "skills:get", "skills:learn", "skills:save", "skills:discard", "skills:delete", "skills:test", "skills:improve"];
const IN = ["status", "say", "heard", "color", "point", "draw", "camera", "voice", "next", "mic", "focus", "rest", "skills", "dictate", "speak"];

contextBridge.exposeInMainWorld("hg", {
  send: (channel: string, data?: unknown) => {
    if (OUT.includes(channel)) ipcRenderer.send(channel, data);
  },
  invoke: (channel: string, data?: unknown) => (OUT.includes(channel) ? ipcRenderer.invoke(channel, data) : Promise.reject(new Error("unknown channel"))),
  on: (channel: string, run: (data: unknown) => void) => {
    if (IN.includes(channel)) ipcRenderer.on(channel, (_e, data) => run(data));
  },
});
