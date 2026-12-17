import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const rootDir = path.resolve(import.meta.dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
const version = manifest.version || "1.0.0";

const distDir = path.join(rootDir, "dist");
const stageDir = path.join(distDir, "stillframe");
const zipPath = path.join(distDir, `stillframe-v${version}.zip`);
const quotePowerShell = (value) => `'${value.replace(/'/g, "''")}'`;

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
];

fs.rmSync(stageDir, { recursive: true, force: true });
fs.rmSync(zipPath, { force: true });
fs.mkdirSync(stageDir, { recursive: true });

for (const file of includeFiles) {
  fs.copyFileSync(path.join(rootDir, file), path.join(stageDir, file));
}

const readme = fs.readFileSync(path.join(rootDir, "README.md"), "utf8");
const packagedReadme = readme.replace(
  /^\[!\[Stillframe preview\]\(assets\/stillframe-showcase-preview\.gif\)\]\(assets\/stillframe-showcase-preview\.gif\)\r?\n/m,
  "",
);
fs.writeFileSync(path.join(stageDir, "README.md"), packagedReadme);

fs.cpSync(path.join(rootDir, "icons"), path.join(stageDir, "icons"), { recursive: true });
fs.cpSync(path.join(rootDir, "scripts"), path.join(stageDir, "scripts"), { recursive: true });
fs.cpSync(path.join(rootDir, "tests"), path.join(stageDir, "tests"), { recursive: true });
fs.cpSync(path.join(rootDir, "vendor"), path.join(stageDir, "vendor"), { recursive: true });

if (process.platform === "win32") {
  const command = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.IO.Compression",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `$sourceDirectory = ${quotePowerShell(stageDir)}`,
    `$zipPath = ${quotePowerShell(zipPath)}`,
    "$archive = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)",
    "try {",
    "  $prefix = $sourceDirectory + [System.IO.Path]::DirectorySeparatorChar",
    "  Get-ChildItem -LiteralPath $sourceDirectory -Recurse -File | Sort-Object FullName | ForEach-Object {",
    "    $entryName = $_.FullName.Substring($prefix.Length).Replace('\\', '/')",
    "    if ($entryName.Contains('\\')) { throw 'ZIP entries must use forward slashes.' }",
    "    $entry = $archive.CreateEntry($entryName, [System.IO.Compression.CompressionLevel]::Optimal)",
    "    $sourceStream = [System.IO.File]::OpenRead($_.FullName)",
    "    $entryStream = $entry.Open()",
    "    try { $sourceStream.CopyTo($entryStream) } finally { $entryStream.Dispose(); $sourceStream.Dispose() }",
    "  }",
    "} finally {",
    "  $archive.Dispose()",
    "}",
  ].join("\n");
  execFileSync(
    "powershell",
    ["-NoProfile", "-Command", command],
    { stdio: "inherit" },
  );
} else {
  execFileSync("zip", ["-r", zipPath, "."], { cwd: stageDir, stdio: "inherit" });
}

fs.rmSync(stageDir, { recursive: true, force: true });
console.log(`Packaged ${zipPath}`);
