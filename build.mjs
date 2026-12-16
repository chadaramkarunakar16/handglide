import { build } from "esbuild";
import fs from "node:fs";

const common = { bundle: true, sourcemap: false, logLevel: "warning" };
if (process.argv.includes("--tests")) {
  fs.rmSync("dist-test", { recursive: true, force: true });
  const entries = fs.readdirSync("tests").filter((f) => f.endsWith(".test.ts")).map((f) => `tests/${f}`);
  await build({ ...common, entryPoints: entries, outdir: "dist-test", platform: "node", format: "esm", outExtension: { ".js": ".mjs" } });
  await build({ ...common, entryPoints: ["src/main/bridge.ts"], outfile: "dist-test/bridge.cjs", platform: "node", format: "cjs" });
} else {
  fs.rmSync("dist", { recursive: true, force: true });
  await build({ ...common, entryPoints: ["src/main/main.ts", "src/main/preload.ts", "src/main/bridge.ts"], outdir: "dist", platform: "node", format: "cjs", external: ["electron"] });
  await build({ ...common, entryPoints: ["src/ui/bar.ts", "src/ui/overlay.ts", "src/ui/settings.ts", "src/ui/skills.ts", "src/ui/mic-worklet.ts"], outdir: "dist", platform: "browser", format: "iife" });
  for (const f of fs.readdirSync("src/ui")) if (/\.(html|css)$/.test(f)) fs.copyFileSync(`src/ui/${f}`, `dist/${f}`);
  if (fs.existsSync("build/icon.png")) fs.copyFileSync("build/icon.png", "dist/icon.png");
}
