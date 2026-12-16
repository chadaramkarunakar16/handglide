// Turns logo.svg into icon.png (and a small-size preview if a path is given), in a window that is never shown.
//   electron build/make-icon.cjs [preview.png]
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

app.whenReady().then(async () => {
  const svg = fs.readFileSync(path.join(__dirname, "logo.svg"), "base64");
  const w = new BrowserWindow({ show: false });
  await w.loadURL("data:text/html,<meta charset=utf-8>");
  const draw = (sheet) => w.webContents.executeJavaScript(`new Promise((done) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = ${sheet ? 760 : 512}; c.height = ${sheet ? 320 : 512};
      const g = c.getContext("2d");
      if (!${sheet}) g.drawImage(img, 0, 0, 512, 512);
      else { g.fillStyle = "#e9e9e9"; g.fillRect(0, 0, 760, 320); let x = 24; for (const s of [256, 128, 64, 32, 16]) { g.drawImage(img, x, 160 - s / 2, s, s); x += s + 40; } }
      done(c.toDataURL("image/png").split(",")[1]);
    };
    img.src = "data:image/svg+xml;base64,${svg}";
  })`);
  fs.writeFileSync(path.join(__dirname, "icon.png"), Buffer.from(await draw(false), "base64"));
  const preview = process.argv.find((a) => a.endsWith("preview.png"));
  if (preview) fs.writeFileSync(preview, Buffer.from(await draw(true), "base64"));
  app.quit();
});
