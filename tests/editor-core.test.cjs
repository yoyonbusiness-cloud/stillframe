const assert = require("node:assert/strict");
const { test } = require("node:test");
const EditorCore = require("../image-editor-core.js");

test("large editor images are capped before allocating full-size canvases", () => {
  assert.equal(EditorCore.isSupportedImageSize(5000, 4000), true);
  assert.equal(EditorCore.isSupportedImageSize(5000, 4001), false);
  assert.equal(EditorCore.isSupportedImageSize(32768, 1), false);
  assert.equal(EditorCore.isSupportedImageSize(0, 100), false);
});

test("undo and redo preserve edits and discard redo after a new edit", () => {
  const history = EditorCore.createHistory();
  const first = { type: "solid", x: 1 };
  const second = { type: "arrow", x: 2 };
  const replacement = { type: "text", x: 3 };

  history.commit(first);
  history.commit(second);
  assert.equal(history.undo(), true);
  assert.deepEqual(history.getActions(), [first]);
  assert.equal(history.canRedo, true);

  history.commit(replacement);
  assert.deepEqual(history.getActions(), [first, replacement]);
  assert.equal(history.canRedo, false);
  assert.equal(history.redo(), false);
});

test("solid redaction paints an opaque black rectangle", () => {
  const calls = [];
  const context = {
    fillStyle: "white",
    fillRect(...rect) { calls.push(rect); },
  };

  EditorCore.drawSolidRedaction(context, { x: 2.7, y: 3.1, width: 7.2, height: 4.1 });

  assert.equal(context.fillStyle, "#000");
  assert.deepEqual(calls, [[2, 3, 8, 5]]);
});

test("edited-image payload retains format and output filename", () => {
  const calls = [];
  const canvas = {
    toDataURL(...args) {
      calls.push(args);
      return "data:image/jpeg;base64,edited";
    },
  };

  const payload = EditorCore.createEditedImagePayload(canvas, "capture.JPEG");

  assert.deepEqual(payload, {
    dataUrl: "data:image/jpeg;base64,edited",
    filename: "capture-edited.jpg",
  });
  assert.deepEqual(calls, [["image/jpeg", 0.95]]);
});

test("OCR errors propagate and always terminate an initialized worker", async () => {
  const calls = [];
  const worker = {
    async recognize() {
      throw new Error("OCR failed");
    },
    async terminate() {
      calls.push("terminated");
    },
  };

  await assert.rejects(
    EditorCore.recognizeCanvas(async () => worker, {}, {}, (value) => calls.push(value ? "started" : "cleared")),
    { message: "OCR failed" },
  );
  assert.deepEqual(calls, ["started", "terminated", "cleared"]);
});

test("OCR worker startup failures are surfaced", async () => {
  await assert.rejects(
    EditorCore.recognizeCanvas(async () => {
      throw new Error("worker unavailable");
    }, {}, {}),
    { message: "worker unavailable" },
  );
});
