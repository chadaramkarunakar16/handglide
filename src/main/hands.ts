import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import readline from "node:readline";
import type { Control } from "../core/snap.ts";

export interface Reply {
  ok: boolean;
  reason?: string;
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  blocked?: string;
  program?: string;
  moved?: boolean;
  n?: number;
  x?: number;
  y?: number;
  held?: boolean;
  title?: string;
  name?: string;
  controls?: Control[];
}

/** The connection to native/hands.ps1. Started once and kept, so no action waits for PowerShell to start. */
export class Hands {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private ready: Promise<void> | null = null;
  private waiting = new Map<number, (r: Reply) => void>();
  private next = 1;

  constructor(
    private script: string,
    private ownPid: number,
    private onEsc: () => void,
  ) {}

  private boot(): Promise<void> {
    if (this.ready) return this.ready;
    this.ready = new Promise<void>((resolve, reject) => {
      // the helper needs no secrets: keys in the environment are not passed on
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/key|token|secret/i.test(k)));
      const p = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", this.script, "-OwnPid", String(this.ownPid)], { windowsHide: true, env });
      this.proc = p;
      const timer = setTimeout(() => {
        this.kill();
        reject(new Error("the mouse and keyboard helper did not start"));
      }, 30_000);
      readline.createInterface({ input: p.stdout }).on("line", (line) => {
        let m: Reply & { ready?: boolean; event?: string; id?: number };
        try {
          m = JSON.parse(line);
        } catch {
          return;
        }
        if (m.ready) {
          clearTimeout(timer);
          resolve();
        } else if (m.event === "esc") {
          this.onEsc();
        } else if (m.id !== undefined) {
          this.waiting.get(m.id)?.(m);
          this.waiting.delete(m.id);
        }
      });
      const ended = () => {
        clearTimeout(timer);
        if (this.proc === p) this.kill();
        reject(new Error("the mouse and keyboard helper stopped"));
      };
      p.on("exit", ended);
      p.on("error", ended);
      p.stdin.on("error", () => {});
    });
    return this.ready;
  }

  /** Starts the helper ahead of time: PowerShell takes a few seconds to come up. */
  warm(): void {
    void this.boot().catch(() => {});
  }

  async send(cmd: Record<string, unknown>, timeoutMs = 20_000): Promise<Reply> {
    try {
      await this.boot();
    } catch (e) {
      return { ok: false, reason: (e as Error).message };
    }
    const id = this.next++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        resolve({ ok: false, reason: "the helper did not answer" });
      }, timeoutMs);
      this.waiting.set(id, (r) => {
        clearTimeout(timer);
        resolve(r);
      });
      this.proc?.stdin.write(`${JSON.stringify({ ...cmd, id })}\n`);
    });
  }

  /** The hard stop: nothing more can be sent to the mouse or keyboard. The next command starts a fresh helper. */
  kill(): void {
    const p = this.proc;
    this.proc = null;
    this.ready = null;
    for (const done of this.waiting.values()) done({ ok: false, reason: "stopped" });
    this.waiting.clear();
    p?.kill();
  }
}
