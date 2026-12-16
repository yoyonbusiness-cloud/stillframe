import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

const chromePath = process.env.STILLFRAME_CHROME_PATH ||
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const rootDir = path.resolve(import.meta.dirname, "..");
const hasBrowserAssets = fs.existsSync(path.join(rootDir, "vendor", "stillframe-ocr", "tesseract.min.js")) &&
  fs.existsSync(path.join(rootDir, "node_modules", "fix-webm-duration", "fix-webm-duration.js"));

function connectCdp(url) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const pending = new Map();
    const listeners = new Map();
    let nextId = 0;
    socket.addEventListener("open", () => {
      resolve({
        send(method, params = {}) {
          const id = ++nextId;
          return new Promise((resolveCommand, rejectCommand) => {
            pending.set(id, { resolve: resolveCommand, reject: rejectCommand });
            socket.send(JSON.stringify({ id, method, params }));
          });
        },
        close() {
          socket.close();
        },
        on(eventName, listener) {
          if (!listeners.has(eventName)) listeners.set(eventName, []);
          listeners.get(eventName).push(listener);
        },
      });
    }, { once: true });
    socket.addEventListener("error", reject, { once: true });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (!message.id) {
        for (const listener of listeners.get(message.method) || []) listener(message.params);
        return;
      }
      if (!pending.has(message.id)) return;
      const command = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) command.reject(new Error(message.error.message));
      else command.resolve(message.result);
    });
    socket.addEventListener("close", () => {
      for (const command of pending.values()) command.reject(new Error("Chrome DevTools connection closed."));
      pending.clear();
    });
  });
}

test("Chrome exports a finite, decodable recent-window clip from synthetic rolling video", {
  skip: !fs.existsSync(chromePath)
    ? "Chrome executable is unavailable"
    : typeof WebSocket !== "function"
      ? "Node WebSocket support is unavailable"
      : !hasBrowserAssets
        ? "Run npm run prepare:assets before browser validation"
        : false,
  timeout: 60000,
}, async (t) => {
  const source = fs.readFileSync(path.join(rootDir, "rolling-clip.js"));
  const sharedSource = fs.readFileSync(path.join(rootDir, "shared.js"));
  const editorSource = fs.readFileSync(path.join(rootDir, "image-editor.js"));
  const editorStyles = fs.readFileSync(path.join(rootDir, "image-editor.css"));
  const durationFixer = fs.readFileSync(
    path.join(rootDir, "node_modules", "fix-webm-duration", "fix-webm-duration.js"),
  );
  const userDir = fs.mkdtempSync(path.join(os.tmpdir(), "stillframe-clip-browser-"));
  let browser;
  let cdp;
  const browserRequests = [];
  const server = http.createServer((request, response) => {
    if (request.url === "/rolling-clip.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(source);
      return;
    }
    if (request.url === "/shared.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(sharedSource);
      return;
    }
    if (request.url === "/fix-webm-duration.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(durationFixer);
      return;
    }
    if (request.url === "/image-editor.js") {
      response.writeHead(200, { "content-type": "text/javascript" });
      response.end(editorSource);
      return;
    }
    if (request.url === "/image-editor.css") {
      response.writeHead(200, { "content-type": "text/css" });
      response.end(editorStyles);
      return;
    }
    if (request.url.startsWith("/vendor/")) {
      const vendorRoot = path.resolve(rootDir, "vendor");
      const assetPath = path.resolve(vendorRoot, decodeURIComponent(request.url.slice("/vendor/".length)));
      if (!assetPath.startsWith(vendorRoot) || !fs.existsSync(assetPath)) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(200, {
        "content-type": assetPath.endsWith(".js") ? "text/javascript" : "application/octet-stream",
      });
      fs.createReadStream(assetPath).pipe(response);
      return;
    }
    if (new URL(request.url, "http://localhost").pathname === "/editor") {
      response.writeHead(200, { "content-type": "text/html" });
      response.end(`<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/image-editor.css">
        <main><button id="recognize" disabled>Recognize text</button>
        <button id="saveEdited" disabled>Save</button><button id="undo" disabled>Undo</button>
        <button id="redo" disabled>Redo</button><button id="copyText" disabled>Copy</button>
        <div class="tool-palette">
          <button class="tool-button" data-tool="blur" aria-pressed="true">Blur</button>
          <button class="tool-button" data-tool="rectangle" aria-pressed="false">Box</button>
        </div>
        <span id="activeToolLabel"></span><span id="activeToolHint"></span><span id="sizeLabel"></span>
        <div id="colorPicker">
          <input id="annotationColor" type="hidden" value="#A8D7B8">
          <button id="colorTrigger" aria-expanded="false"><span id="colorSwatch"></span><span id="colorHexLabel"></span></button>
          <div id="colorPopover" hidden><button id="closeColorPicker">Close</button>
            <div id="colorPlane" tabindex="0"><span id="colorPlaneMarker"></span></div>
            <input id="colorHue" type="range" min="0" max="359" value="31">
            <button type="button" class="color-preset" data-color="#3B82F6">Blue</button>
            <input id="colorHex" value="#A8D7B8"><p id="colorError" hidden></p>
          </div>
        </div>
        <input id="annotationText"><span id="canvasDimensions"></span>
        <select id="strokeWidth"><option value="5">Medium</option></select>
        <div class="canvas-wrap"><div class="canvas-stage">
          <canvas id="imageCanvas"></canvas><canvas id="previewCanvas"></canvas>
        </div></div><p id="filename"></p><p id="status"></p>
        <textarea id="recognizedText"></textarea><div id="suggestions"></div></main>
        <script>
        HTMLCanvasElement.prototype.setPointerCapture = function () {};
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: async text => { window.copiedText = text; } },
        });
        const source = document.createElement("canvas");
        source.width = 1000; source.height = 180;
        const painter = source.getContext("2d");
        painter.fillStyle = "#fff"; painter.fillRect(0, 0, source.width, source.height);
        painter.fillStyle = "#000"; painter.font = "bold 72px Arial";
        painter.fillText("STILLFRAME OCR TEST 12345", 24, 120);
        window.originalScreenshot = source.toDataURL("image/png");
        window.chrome = { runtime: {
          lastError: null,
          getURL: path => new URL(path, location.href).href,
          sendMessage: (message, callback) => setTimeout(() => callback({
            ok: true, shot: { filename: "synthetic.png", dataUrl: source.toDataURL("image/png") },
          }), 0),
        }};
        </script>
        <script src="/shared.js"></script>
        <script src="/vendor/stillframe-ocr/tesseract.min.js"></script>
        <script src="/image-editor.js"></script>
        <script>
        window.ocrTestPromise = (async () => {
          const waitFor = async (predicate) => {
            const deadline = performance.now() + 20000;
            while (!predicate() && performance.now() < deadline) {
              await new Promise(resolve => setTimeout(resolve, 50));
            }
            if (!predicate()) {
              throw new Error("OCR test timed out: " + document.querySelector("#status").textContent);
            }
          };
          await waitFor(() => !document.querySelector("#recognize").disabled);
          document.querySelector("#recognize").click();
          await waitFor(() => document.querySelector("#status").textContent.startsWith("Recognition complete") ||
            document.querySelector("#status").dataset.tone === "error");
          const canvas = document.querySelector("#imageCanvas");
          const unchangedBeforeReview = canvas.toDataURL() === window.originalScreenshot;
          const wordBlurButton = document.querySelector(".word-suggestion button");
          if (wordBlurButton) wordBlurButton.click();
          const manuallyRedacted = canvas.toDataURL();
          const bounds = canvas.getBoundingClientRect();
          document.querySelector('[data-tool="rectangle"]').click();
          const activeToolBox = document.querySelector("#activeToolLabel").textContent;
          const activeButton = document.querySelector('[data-tool="rectangle"]').getAttribute("aria-pressed");
          const colorTrigger = document.querySelector("#colorTrigger");
          colorTrigger.click();
          const colorPickerOpened = colorTrigger.getAttribute("aria-expanded") === "true";
          document.querySelector('[data-color="#3B82F6"]').click();
          const selectedColor = document.querySelector("#annotationColor").value;
          const colorPickerClosed = colorTrigger.getAttribute("aria-expanded") === "false";
          colorTrigger.click();
          const colorHex = document.querySelector("#colorHex");
          colorHex.value = "#12ab34";
          colorHex.dispatchEvent(new Event("input", { bubbles: true }));
          const manualHex = document.querySelector("#annotationColor").value;
          colorHex.value = "#12ab";
          colorHex.dispatchEvent(new Event("input", { bubbles: true }));
          const invalidColorShown = colorHex.getAttribute("aria-invalid") === "true" &&
            !document.querySelector("#colorError").hidden;
          colorHex.dispatchEvent(new Event("blur"));
          const invalidColorRecovered = colorHex.value === "#12AB34" &&
            document.querySelector("#colorError").hidden;
          document.body.click();
          const outsideClickClosed = colorTrigger.getAttribute("aria-expanded") === "false";
          colorTrigger.click();
          document.dispatchEvent(new KeyboardEvent("keydown", {
            key: "Escape", bubbles: true, cancelable: true,
          }));
          const escapeClosed = colorTrigger.getAttribute("aria-expanded") === "false";
          const previewCanvas = document.querySelector("#previewCanvas");
          const emptyPreview = previewCanvas.toDataURL();
          const pointer = (type, x, y) => canvas.dispatchEvent(new PointerEvent(type, {
            bubbles: true, clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0,
          }));
          pointer("pointerdown", bounds.left + 100, bounds.top + 40);
          pointer("pointermove", bounds.left + 180, bounds.top + 80);
          const previewVisible = previewCanvas.toDataURL() !== emptyPreview;
          pointer("pointerup", bounds.left + 180, bounds.top + 80);
          const previewCleared = previewCanvas.toDataURL() === emptyPreview;
          const annotated = canvas.toDataURL();
          document.dispatchEvent(new KeyboardEvent("keydown", {
            key: "z", ctrlKey: true, bubbles: true, cancelable: true,
          }));
          const undoRestored = canvas.toDataURL() === manuallyRedacted;
          document.dispatchEvent(new KeyboardEvent("keydown", {
            key: "y", ctrlKey: true, bubbles: true, cancelable: true,
          }));
          const redoRestored = canvas.toDataURL() === annotated;
          document.dispatchEvent(new KeyboardEvent("keydown", {
            key: "h", bubbles: true, cancelable: true,
          }));
          const shortcutTool = document.querySelector("#activeToolLabel").textContent;
          document.querySelector(".word-suggestion button:nth-of-type(2)").click();
          await new Promise(resolve => setTimeout(resolve, 0));
          const copiedWord = window.copiedText;
          window.copiedText = "";
          document.querySelector("#copyText").click();
          await new Promise(resolve => setTimeout(resolve, 0));
          return {
            text: document.querySelector("#recognizedText").value,
            copiedWord,
            copiedAll: window.copiedText,
            suggestions: document.querySelector("#suggestions").childElementCount,
            wordSuggestions: document.querySelectorAll(".word-suggestion").length,
            error: document.querySelector("#status").dataset.tone === "error",
            unchangedBeforeReview,
            manuallyRedacted: manuallyRedacted !== window.originalScreenshot,
            annotationApplied: annotated !== manuallyRedacted,
            activeTool: activeToolBox,
            activeToolHint: document.querySelector("#activeToolHint").textContent,
            sizeLabel: document.querySelector("#sizeLabel").textContent,
            activeButton,
            colorPickerOpened,
            selectedColor,
            colorPickerClosed,
            manualHex,
            invalidColorShown,
            invalidColorRecovered,
            outsideClickClosed,
            escapeClosed,
            shortcutTool,
            previewVisible,
            previewCleared,
            undoRestored,
            redoRestored,
          };
        })();
        </script>`);
      return;
    }
    response.writeHead(200, { "content-type": "text/html" });
    response.end(`<!doctype html><meta charset="utf-8"><canvas id="source" width="320" height="180"></canvas>
      <script src="/fix-webm-duration.js"></script><script src="/rolling-clip.js"></script><script>
      window.testPromise = (async () => {
        const canvas = document.querySelector("#source");
        const context = canvas.getContext("2d");
        const startedAt = performance.now();
        function paint() {
          const elapsed = (performance.now() - startedAt) / 1000;
          const value = Math.min(240, 20 + Math.floor(elapsed * 34));
          context.fillStyle = "rgb(" + value + ",30,60)";
          context.fillRect(0, 0, canvas.width, canvas.height);
          requestAnimationFrame(paint);
        }
        paint();
        const stream = canvas.captureStream(30);
        const audioContext = new AudioContext();
        const oscillator = audioContext.createOscillator();
        const gain = audioContext.createGain();
        const audioDestination = audioContext.createMediaStreamDestination();
        gain.gain.value = 0.1;
        oscillator.connect(gain);
        gain.connect(audioDestination);
        oscillator.start();
        stream.addTrack(audioDestination.stream.getAudioTracks()[0]);
        const mimeType = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
          ? "video/webm;codecs=vp8,opus"
          : MediaRecorder.isTypeSupported("video/webm;codecs=vp8") ? "video/webm;codecs=vp8" : "";
        const buffer = StillframeRollingClip.createBuffer(stream, {
          durationMs: 5000,
          segmentMs: 500,
          mimeType,
        });
        let memoryFailure = "";
        const limitedBuffer = StillframeRollingClip.createBuffer(stream, {
          durationMs: 5000,
          segmentMs: 500,
          maxBytes: 1,
          mimeType,
          onFailure: reason => { memoryFailure = reason; },
        });
        buffer.start();
        limitedBuffer.start();
        await new Promise(resolve => setTimeout(resolve, 6200));
        const status = buffer.getStatus();
        const snapshot = await buffer.snapshot();
        const output = await StillframeRollingClip.renderRecentClip(snapshot, { mimeType, hasAudio: true });
        const url = URL.createObjectURL(output.blob);
        const video = document.createElement("video");
        video.muted = true;
        video.src = url;
        await new Promise((resolve, reject) => {
          video.addEventListener("loadedmetadata", resolve, { once: true });
          video.addEventListener("error", () => reject(new Error("final video did not decode")), { once: true });
        });
        const sample = async (time) => {
          video.currentTime = time;
          await new Promise(resolve => video.addEventListener("seeked", resolve, { once: true }));
          const sampleCanvas = document.createElement("canvas");
          sampleCanvas.width = 1;
          sampleCanvas.height = 1;
          const sampleContext = sampleCanvas.getContext("2d");
          sampleContext.drawImage(video, 0, 0, 1, 1);
          return sampleContext.getImageData(0, 0, 1, 1).data[0];
        };
        const firstFrameValue = await sample(0.1);
        const lastFrameValue = await sample(Math.max(0, video.duration - 0.15));
        const audioProbe = new AudioContext();
        const audioData = await audioProbe.decodeAudioData(await output.blob.arrayBuffer());
        const audioSamples = audioData.getChannelData(0);
        const audioRms = Math.sqrt(audioSamples.reduce((sum, value) => sum + value * value, 0) / audioSamples.length);
        await audioProbe.close();
        oscillator.stop();
        await audioContext.close();
        buffer.stop(true);
        limitedBuffer.stop(true);
        stream.getTracks().forEach(track => track.stop());
        URL.revokeObjectURL(url);
        return {
          state: status.state,
          duration: video.duration,
          finite: Number.isFinite(video.duration),
          width: video.videoWidth,
          firstFrameValue,
          lastFrameValue,
          audioRms,
          audioDuration: audioData.duration,
          segmentCount: snapshot.segments.length,
          memoryFailure,
        };
      })();
      </script>`);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  t.after(async () => {
    cdp?.close();
    if (browser && browser.exitCode === null) {
      browser.kill();
      await Promise.race([
        new Promise((resolve) => browser.once("exit", resolve)),
        delay(3000),
      ]);
    }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(userDir, { recursive: true, force: true });
  });

  browser = spawn(chromePath, [
    "--headless=new",
    "--disable-gpu",
    "--no-sandbox",
    "--autoplay-policy=no-user-gesture-required",
    "--remote-debugging-port=0",
    `--user-data-dir=${userDir}`,
    "about:blank",
  ], { stdio: "ignore" });

  const activePortFile = path.join(userDir, "DevToolsActivePort");
  let debuggingPort = "";
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (browser.exitCode !== null) throw new Error("Chrome exited before starting DevTools.");
    if (fs.existsSync(activePortFile)) {
      [debuggingPort] = fs.readFileSync(activePortFile, "utf8").split(/\r?\n/);
      if (debuggingPort) break;
    }
    await delay(100);
  }
  assert.ok(debuggingPort, "Chrome DevTools did not start");
  const pages = await fetch(`http://127.0.0.1:${debuggingPort}/json/list`).then((response) => response.json());
  const page = pages.find((target) => target.type === "page");
  assert.ok(page, "Chrome did not open a page target");
  cdp = await connectCdp(page.webSocketDebuggerUrl);
  cdp.on("Network.requestWillBeSent", (requestEvent) => browserRequests.push(requestEvent.request.url));
  await cdp.send("Network.enable");
  await cdp.send("Page.enable");
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/` });
  const evaluation = await cdp.send("Runtime.evaluate", {
    expression: `new Promise(resolve => {
      const waitForTest = () => {
        if (window.testPromise) {
          window.testPromise.then(resolve, error => resolve({ error: error.message, stack: error.stack }));
        } else {
          setTimeout(waitForTest, 25);
        }
      };
      waitForTest();
    })`,
    awaitPromise: true,
    returnByValue: true,
  });
  assert.ok(evaluation.result, JSON.stringify(evaluation));
  const result = evaluation.result.value;
  assert.ok(result, JSON.stringify(evaluation));
  assert.ok(!result.error, result.stack || result.error);
  assert.equal(result.state, "ready", "synthetic recording should fill the five-second rolling window");
  assert.equal(result.finite, true);
  assert.ok(Math.abs(result.duration - 5) <= 0.35, `expected a five-second clip, got ${result.duration}s`);
  assert.ok(result.width > 0, "exported video must have decodable dimensions");
  assert.ok(result.segmentCount >= 8, "recent clip should be assembled from independent segments");
  assert.equal(result.memoryFailure, "buffer-limit", "buffer memory must be capped with an explicit failure");
  assert.ok(result.firstFrameValue >= 45 && result.firstFrameValue < 130,
    `first frame should come from the recent window, got ${result.firstFrameValue}`);
  assert.ok(result.lastFrameValue > 170 && result.lastFrameValue <= 245,
    `last frame should come from the latest recording, got ${result.lastFrameValue}`);
  assert.ok(result.audioRms > 0.01, `available synthetic audio should remain in the output, got RMS ${result.audioRms}`);
  assert.ok(Math.abs(result.audioDuration - 5) <= 0.4,
    `audio duration should match the five-second video, got ${result.audioDuration}s`);

  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port}/editor?id=synthetic` });
  const ocrEvaluation = await cdp.send("Runtime.evaluate", {
    expression: `new Promise(resolve => {
      const deadline = Date.now() + 55000;
      const waitForTest = () => {
        if (window.ocrTestPromise) {
          window.ocrTestPromise.then(resolve, error => resolve({ error: error.message, stack: error.stack }));
        } else if (Date.now() >= deadline) {
          resolve({ error: "OCR editor did not initialize" });
        } else {
          setTimeout(waitForTest, 25);
        }
      };
      waitForTest();
    })`,
    awaitPromise: true,
    returnByValue: true,
  });
  const ocrResult = ocrEvaluation.result.value;
  assert.ok(!ocrResult.error, ocrResult.stack || ocrResult.error);
  assert.equal(ocrResult.error, false, "local OCR should finish without an error");
  assert.match(ocrResult.text.toUpperCase(), /STILLFRAME/);
  assert.ok(ocrResult.suggestions > 0, "recognized lines should be reviewable");
  assert.ok(ocrResult.wordSuggestions > 0, "recognized words should be individually reviewable and redacted");
  assert.equal(ocrResult.unchangedBeforeReview, true, "OCR must not redact automatically");
  assert.equal(ocrResult.manuallyRedacted, true, "a reviewed OCR region should be manually redacted");
  assert.equal(ocrResult.annotationApplied, true, "annotations should alter the screenshot");
  assert.equal(ocrResult.activeTool, "Box", "the selected tool should be identified in the editor");
  assert.equal(ocrResult.activeButton, "true", "the selected tool button should be visibly and accessibly active");
  assert.equal(ocrResult.colorPickerOpened, true, "the custom color panel should open on demand");
  assert.equal(ocrResult.selectedColor, "#3B82F6", "preset color selection should update annotation color");
  assert.equal(ocrResult.colorPickerClosed, true, "choosing a color should close the picker");
  assert.equal(ocrResult.manualHex, "#12AB34", "valid manual hex colors should update annotations");
  assert.equal(ocrResult.invalidColorShown, true, "invalid hex input should be called out");
  assert.equal(ocrResult.invalidColorRecovered, true, "invalid hex input should recover to the last valid color");
  assert.equal(ocrResult.outsideClickClosed, true, "clicking outside should close the color panel");
  assert.equal(ocrResult.escapeClosed, true, "Escape should close the color panel");
  assert.equal(ocrResult.previewVisible, true, "the current drag should preview before it is committed");
  assert.equal(ocrResult.previewCleared, true, "the drag preview should clear after committing");
  assert.equal(ocrResult.shortcutTool, "Highlight", "tool letters should select their editor tool");
  assert.equal(ocrResult.undoRestored, true, "undo should restore the previous edit");
  assert.equal(ocrResult.redoRestored, true, "redo should restore the annotation");
  assert.ok(ocrResult.copiedWord, "recognized words should be copyable individually");
  assert.equal(ocrResult.copiedAll, ocrResult.text, "the complete organized OCR text should be copyable");
  const remoteRequests = browserRequests.filter(
    (url) => /^https?:/.test(url) && !url.startsWith(`http://127.0.0.1:${port}/`),
  );
  assert.deepEqual(remoteRequests, [], "OCR and clip processing must not load code or models from remote servers");
});
