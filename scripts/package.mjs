import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const rootDir = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const version = manifest.version || "1.0.0";

const distDir = path.join(rootDir, "dist");
const stageDir = path.join(distDir, "stillframe");
const zipPath = path.join(distDir, `stillframe-v${version}.zip`);

const includeFiles = [
  "manifest.json",
  "package.json",
  "package-lock.json",
  "shared.js",
  "background.js",
  "content.js",
  "popup.html",
  "popup.css",
  "popup.js",
  "capture-window.html",
  "capture-window.css",
  "capture-window.js",
  "image-editor.html",
  "image-editor-core.js",
  "image-editor.css",
  "image-editor.js",
  "THIRD_PARTY_NOTICES.txt",
  "rolling-clip.js",
  "LICENSE",
  "README.md",
];

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

for (const file of includeFiles) {
  fs.copyFileSync(path.join(rootDir, file), path.join(stageDir, file));
}

fs.cpSync(path.join(rootDir, "assets"), path.join(stageDir, "assets"), { recursive: true });
fs.cpSync(path.join(rootDir, "icons"), path.join(stageDir, "icons"), { recursive: true });
fs.cpSync(path.join(rootDir, "scripts"), path.join(stageDir, "scripts"), { recursive: true });
fs.cpSync(path.join(rootDir, "tests"), path.join(stageDir, "tests"), { recursive: true });
fs.cpSync(path.join(rootDir, "vendor"), path.join(stageDir, "vendor"), { recursive: true });

if (process.platform === "win32") {
  execFileSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Compress-Archive -Path '${stageDir}\\*' -DestinationPath '${zipPath}' -Force`,
    ],
    { stdio: "inherit" },
  );
} else {
  execFileSync("zip", ["-r", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
}

fs.rmSync(stageDir, { recursive: true, force: true });
console.log(`Packaged ${zipPath}`);
