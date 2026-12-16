/** What preload.ts hands to the pages. */
export interface Bridge {
  send(channel: string, data?: unknown): void;
  invoke(channel: string, data?: unknown): Promise<unknown>;
  on(channel: string, run: (data: unknown) => void): void;
}
