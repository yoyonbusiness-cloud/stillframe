import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../shared.js");
const rootDir = path.resolve(import.meta.dirname, "..");

test("manifest.json is valid MV3 and includes shared.js before content.js", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.content_scripts[0].js, ["shared.js", "content.js"]);
  assert.ok(manifest.commands["clean-capture"]);
  assert.ok(manifest.commands["toggle-subs"]);
});

test("formatVideoPos formats seconds cleanly", () => {
  assert.equal(shared.formatVideoPos(0), "0m00s");
  assert.equal(shared.formatVideoPos(862.9), "14m22s");
  assert.equal(shared.formatVideoPos(3665), "1h01m05s");
  assert.equal(shared.formatVideoPos(NaN), "0m00s");
});

test("sanitizeTitle strips streaming site suffixes and unsafe characters", () => {
  assert.equal(shared.sanitizeTitle("Frieren: Ep 08 - YouTube"), "Frieren-Ep-08");
  assert.equal(shared.sanitizeTitle("Movie Night | Netflix"), "Movie-Night");
  assert.equal(shared.sanitizeTitle("   "), "video");
});

test("buildCaptureFilename expands all tokens including {title} and {pos}", () => {
  const now = new Date(2026, 11, 1, 19, 30, 5);
  const out = shared.buildCaptureFilename("{title}-{pos}-{date}-{time}-{n}", {
    now,
    counter: 7,
    title: "Show Name | Crunchyroll",
    videoTime: 125,
    format: "jpg",
    suffix: "-subs",
  });
  assert.equal(out, "Show-Name-2m05s-20261201-193005-7-subs.jpg");
});

test("detectBlackBars crops uniform letterbox bars and ignores normal content", () => {
  const w = 120;
  const h = 90;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const inBars = y < 12 || y >= 78 || x < 10 || x >= 110;
      rgba[i] = inBars ? 4 : 180;
      rgba[i + 1] = inBars ? 4 : 140;
      rgba[i + 2] = inBars ? 4 : 110;
      rgba[i + 3] = 255;
    }
  }
  const crop = shared.detectBlackBars(rgba, w, h);
  assert.deepEqual(crop, { x: 10, y: 12, width: 100, height: 66, trimmed: true });
});

test("detectBlackBars returns null when no significant bars exist", () => {
  const w = 80;
  const h = 80;
  const rgba = new Uint8ClampedArray(w * h * 4).fill(120);
  assert.equal(shared.detectBlackBars(rgba, w, h), null);
});
