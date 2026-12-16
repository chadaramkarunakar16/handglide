/** Which program opens a web page: the user's own browser, or a separate guest window that is signed in nowhere. */
export const BROWSERS = ["chrome", "edge", "firefox", "brave"] as const;
export type Browser = (typeof BROWSERS)[number];

const PLACES: Record<Browser, string> = {
  chrome: "Google/Chrome/Application/chrome.exe",
  edge: "Microsoft/Edge/Application/msedge.exe",
  firefox: "Mozilla Firefox/firefox.exe",
  brave: "BraveSoftware/Brave-Browser/Application/brave.exe",
};

/**
 * The program and arguments, or null when that browser is not installed. A guest window has its own empty profile
 * folder, so nothing of the user's (logins, history, open tabs) is in it.
 */
export function launch(want: Browser | "", guest: boolean, url: string, guestDir: string, env: Record<string, string | undefined>, exists: (p: string) => boolean): { name: Browser; exe: string; args: string[] } | null {
  const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((r): r is string => !!r);
  for (const name of want ? [want] : BROWSERS) {
    const exe = roots.map((r) => `${r}/${PLACES[name]}`).find(exists);
    if (!exe) continue;
    const args = !guest ? [url] : name === "firefox" ? ["-private-window", url] : [`--user-data-dir=${guestDir}`, "--guest", "--no-first-run", "--no-default-browser-check", url];
    return { name, exe, args };
  }
  return null;
}
