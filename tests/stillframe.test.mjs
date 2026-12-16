import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const shared = require("../shared.js");
const rootDir = path.resolve(import.meta.dirname, "..");

test("manifest.json is valid MV3 and loads the rolling clip helper before content.js", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(rootDir, "manifest.json"), "utf8"));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.content_scripts[0].js, [
    "shared.js",
    "rolling-clip.js",
    "vendor/fix-webm-duration/fix-webm-duration.js",
    "content.js",
  ]);
  assert.match(manifest.content_security_policy.extension_pages, /wasm-unsafe-eval/);
  assert.ok(manifest.commands["clean-capture"]);
  assert.ok(manifest.commands["toggle-subs"]);
  assert.ok(manifest.commands["save-last-clip"]);
  assert.ok(manifest.commands["record-next-clip"]);
  assert.equal(manifest.commands["clean-capture"].suggested_key.default, "Alt+Shift+S");
  assert.equal(manifest.commands["save-last-clip"].suggested_key.default, "Alt+Shift+C");
  assert.equal(manifest.commands["record-next-clip"].suggested_key.default, "Alt+Shift+R");
});

test("clip duration setting defaults to five seconds and accepts bounded whole seconds", () => {
  assert.equal(shared.DEFAULTS.clipDuration, 5);
  assert.equal(shared.DEFAULTS.captureScope, "auto");
  assert.equal(shared.DEFAULTS.quality, 1);
  assert.equal(shared.DEFAULTS.chooseLocation, false);
  assert.equal(shared.isValidClipDuration(1), true);
  assert.equal(shared.isValidClipDuration(60), true);
  assert.equal(shared.isValidClipDuration(0), false);
  assert.equal(shared.isValidClipDuration(5.5), false);
  assert.equal(shared.isValidClipDuration(Infinity), false);
  assert.equal(shared.isValidClipDuration(61), false);
  assert.equal(shared.normalizeClipDuration("5"), shared.DEFAULTS.clipDuration);
  assert.equal(shared.isValidCaptureScope("area"), true);
  assert.equal(shared.isValidCaptureScope("unknown"), false);
});

test("selected screenshot regions map to captured image pixels", () => {
  assert.deepEqual(
    shared.mapCaptureRectToImage(
      { x: 10.5, y: 5.5, width: 25, height: 20 },
      100,
      50,
      200,
      100,
    ),
    { x: 21, y: 11, width: 50, height: 40 },
  );
  assert.equal(shared.mapCaptureRectToImage({ x: 2, y: 2, width: 1, height: 1 }, 100, 100, 200, 200), null);
});

test("OCR lines are normalized and ordered by paragraph and screen position", () => {
  const line = (text, x0, y0, words = []) => ({
    text,
    confidence: 90,
    bbox: { x0, y0, x1: x0 + 40, y1: y0 + 10 },
    words,
  });
  const result = shared.organizeOcrBlocks([
    {
      paragraphs: [
        { bbox: { x0: 0, y0: 50, x1: 40, y1: 60 }, lines: [line("  Later   text ", 0, 50)] },
        {
          bbox: { x0: 0, y0: 10, x1: 40, y1: 30 },
          lines: [
            line("Second line", 0, 20),
            line("First line", 0, 10, [
              { text: "First", bbox: { x0: 0, y0: 10, x1: 20, y1: 20 } },
              { text: "line", bbox: { x0: 22, y0: 10, x1: 40, y1: 20 } },
            ]),
          ],
        },
      ],
    },
    {
      paragraphs: [
        { bbox: { x0: 100, y0: 10, x1: 140, y1: 20 }, lines: [line("Right column", 100, 10)] },
      ],
    },
  ]);
  assert.equal(result.text, "First line\nSecond line\n\nRight column\n\nLater text");
  assert.deepEqual(result.lines.map((item) => item.text), [
    "First line",
    "Second line",
    "Right column",
    "Later text",
  ]);
  assert.deepEqual(result.lines[0].words.map((word) => word.text), ["First", "line"]);
});

test("recording MIME selection prefers WebM and falls back to supported formats", () => {
  const webmFirst = shared.selectRecordingMimeType({
    isTypeSupported: (type) => type.startsWith("video/webm"),
  });
  assert.equal(webmFirst, "video/webm;codecs=vp9,opus");

  const mp4Only = shared.selectRecordingMimeType({
    isTypeSupported: (type) => type === "video/mp4",
  });
  assert.equal(mp4Only, "video/mp4");
  assert.equal(shared.selectRecordingMimeType({ isTypeSupported: () => false }), "");
});

test("MediaRecorder availability checks the provided browser scope", () => {
  assert.equal(shared.isMediaRecorderAvailable({ MediaRecorder: function MediaRecorder() {} }), true);
  assert.equal(shared.isMediaRecorderAvailable({ MediaRecorder: undefined }), false);
  assert.equal(shared.isMediaRecorderAvailable(null), false);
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
  assert.equal(
    shared.buildCaptureFilename("clip-{date}-{time}", { now, extension: "webm" }),
    "clip-20261201-193005.webm",
  );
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
